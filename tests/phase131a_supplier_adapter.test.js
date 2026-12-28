import test from 'node:test';
import assert from 'node:assert/strict';

import {
  SUPPLIER_PROGRAM_STATUS,
  SUPPLIER_PROGRAMS,
  SupplierFeedAdapter,
  parseCsv,
  parseAdcellCsvFeed,
  dedupeSupplierFeedRecords,
  linkSupplierRecordsToCatalog,
  selectPriorityPilotCandidates,
  createSupplierAdapter,
  getSupplierProgram,
  listSupplierPrograms
} from '../src/affiliate/SupplierFeedAdapter.js';

const HEADERS = [
  'Product deeplink', 'Product title', 'Product description', 'Manufacturer',
  'Gross price', 'Currency', 'EAN', 'AAN', 'HAN', 'Product image URL',
  'Product category', 'Availability', 'Delivery time'
];

function csvRow(values = {}) {
  const defaults = {
    deeplink: 'https://www.simon-profi-technik.de/stihl-mahkopf-autocut-27-2.html',
    title: 'STIHL Mähkopf AutoCut 27-2',
    description: 'STIHL Mähkopf für Motorsensen',
    manufacturer: 'STIHL',
    price: '34.90',
    currency: 'EUR',
    ean: '4006381333931',
    aan: '40028202302',
    han: '40028202302',
    image: 'https://www.simon-profi-technik.de/media/autocut.jpg',
    category: 'Ersatzteile',
    availability: 'Auf Lager',
    delivery: '2-8 Werktage',
    ...values
  };
  return [
    defaults.deeplink, defaults.title, defaults.description, defaults.manufacturer,
    defaults.price, defaults.currency, defaults.ean, defaults.aan, defaults.han,
    defaults.image, defaults.category, defaults.availability, defaults.delivery
  ];
}

function buildCsv(rows, headers = HEADERS, delimiter = ';') {
  const escape = (value) => {
    const text = String(value ?? '');
    return /["\n\r;,]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return [headers, ...rows].map((row) => row.map(escape).join(delimiter)).join('\r\n') + '\r\n';
}

test('Phase 131A ADCELL program 12457 is registered as ended and the adapter is disabled by default', () => {
  const program = getSupplierProgram('simon_profi_technik_adcell_12457');
  assert.ok(program);
  assert.equal(program.network, 'ADCELL');
  assert.equal(program.program_id, 12457);
  assert.equal(program.status, SUPPLIER_PROGRAM_STATUS.ENDED);
  assert.equal(program.ended_at, '2026-03-01');
  assert.equal(program.active, false);
  assert.equal(program.authorized, false);
  assert.equal(program.feed_url, null);
  assert.equal(listSupplierPrograms().length, Object.keys(SUPPLIER_PROGRAMS).length);

  const adapter = createSupplierAdapter('simon_profi_technik_adcell_12457', {
    ownerAuthorizationConfirmed: true,
    authorizedFeedUrl: 'https://feeds.example.test/simon.csv',
    deeplinkTemplate: 'https://track.example.test/click?url={url}'
  });
  assert.ok(adapter);
  assert.equal(adapter.enabled, false, 'an ended program stays disabled even with owner flags');
  const status = adapter.getStatus();
  assert.equal(status.enabled, false);
  assert.equal(status.activation_allowed, false);
  const parsed = adapter.normalizeCsv(buildCsv([csvRow()]));
  assert.equal(parsed.ok, false);
  assert.deepEqual(parsed.errors, ['SUPPLIER_ADAPTER_DISABLED']);
  assert.equal(parsed.records.length, 0);
  const link = adapter.buildTrackedLink('https://www.simon-profi-technik.de/stihl-mahkopf-autocut-27-2.html');
  assert.equal(link.valid, false);
  assert.equal(link.url, null);
  assert.equal(link.reason, 'SUPPLIER_ADAPTER_DISABLED');
  assert.equal(createSupplierAdapter('unknown_program'), null);
});

test('Phase 131A CSV parser handles quoted fields, semicolons and embedded newlines', () => {
  const csv = 'A;B\n"hello; world";"line 1\nline 2"\n"quoted ""text""";plain\n';
  const parsed = parseCsv(csv);
  assert.equal(parsed.delimiter, ';');
  assert.deepEqual(parsed.rows, [
    ['A', 'B'],
    ['hello; world', 'line 1\nline 2'],
    ['quoted "text"', 'plain']
  ]);
});

test('Phase 131A ADCELL CSV mapping produces candidates only, without invented links or shipping proof', () => {
  const csv = buildCsv([csvRow()]);
  const result = parseAdcellCsvFeed(csv, { programId: 'simon_profi_technik_adcell_12457' });
  assert.equal(result.ok, true);
  assert.equal(result.delimiter, ';');
  assert.equal(result.records.length, 1);
  assert.equal(result.rejected_rows.length, 0);
  const record = result.records[0];
  assert.equal(record.record_type, 'SUPPLIER_FEED_CANDIDATE');
  assert.equal(record.activation_allowed, false);
  assert.equal(record.status, 'NEEDS_EVIDENCE');
  assert.equal(record.activation_gate, 'TWO_GATE_AND_SHIPPING_EVIDENCE_REQUIRED');
  assert.equal(record.ean, '4006381333931');
  assert.equal(record.ean_valid, true);
  assert.equal(record.manufacturer_article_number, '40028202302');
  assert.equal(record.part_number, '40028202302');
  assert.equal(record.part_number_source, 'HAN');
  assert.equal(record.supplier_deeplink, 'https://www.simon-profi-technik.de/stihl-mahkopf-autocut-27-2.html');
  assert.equal(record.tracking_url, null);
  assert.equal(record.nl_delivery_proven, false);
  assert.equal(record.de_delivery_proven, false);
  assert.equal(record.gross_price, 34.9);
  assert.equal(record.currency, 'EUR');

  // German headers are accepted too.
  const germanHeaders = [
    'Produkt-Deeplink', 'Produkt-Titel', 'Produktbeschreibung', 'Hersteller',
    'Bruttopreis', 'Währung', 'EAN', 'Anbieter Artikelnummer', 'Herstellerartikelnummer',
    'Produktbild-URL', 'Produktkategorie', 'Verfügbarkeit', 'Lieferzeit'
  ];
  const german = parseAdcellCsvFeed(buildCsv([csvRow()], germanHeaders));
  assert.equal(german.ok, true);
  assert.equal(german.records.length, 1);
});

test('Phase 131A supplier feed rejects insecure links, missing identifiers and invalid rows', () => {
  const insecure = csvRow({ deeplink: 'http://www.simon-profi-technik.de/item.html' });
  const noIdentifier = csvRow({ ean: '', aan: '', han: '' });
  const badPrice = csvRow({ price: '0' });
  const invalidImage = csvRow({ image: 'javascript:alert(1)' });
  const csv = buildCsv([insecure, noIdentifier, badPrice, invalidImage]);
  const result = parseAdcellCsvFeed(csv);
  assert.equal(result.ok, true);
  assert.equal(result.records.length, 0);
  assert.equal(result.rejected_rows.length, 4);
  assert.ok(result.rejected_rows[0].reasons.includes('DEEPLINK_NOT_HTTPS'));
  assert.ok(result.rejected_rows[1].reasons.includes('PRODUCT_IDENTIFIER_MISSING'));
  assert.ok(result.rejected_rows[2].reasons.includes('GROSS_PRICE_INVALID'));
  assert.ok(result.rejected_rows[3].reasons.includes('IMAGE_URL_INVALID'));

  const headersWithoutIdentifier = HEADERS.filter((header) => !['EAN', 'AAN', 'HAN'].includes(header));
  const missing = parseAdcellCsvFeed(buildCsv([csvRow()], headersWithoutIdentifier));
  assert.equal(missing.ok, false);
  assert.ok(missing.errors.includes('MISSING_IDENTIFIER_COLUMNS:EAN,AAN,HAN'));

  const invalidEan = parseAdcellCsvFeed(buildCsv([csvRow({ ean: '4006381333932' })]));
  assert.equal(invalidEan.ok, true);
  assert.equal(invalidEan.records.length, 1);
  assert.equal(invalidEan.records[0].ean, null);
  assert.equal(invalidEan.records[0].ean_valid, false);
  assert.ok(invalidEan.records[0].warnings.includes('EAN_INVALID_GTIN'));
});

test('Phase 131A pilot selection is capped at 100 exact GSC-priority parts and never activates', () => {
  const rows = [];
  const priority = [];
  for (let i = 1; i <= 120; i++) {
    const part = String(40000000000 + i);
    priority.push(part);
    rows.push(csvRow({ han: part, aan: part, ean: '' }));
  }
  rows.push(csvRow({ han: '99999999999', aan: '99999999999', ean: '' }));
  const parsed = parseAdcellCsvFeed(buildCsv(rows));
  assert.equal(parsed.ok, true);
  assert.equal(parsed.records.length, 121);
  const pilot = selectPriorityPilotCandidates(parsed.records, priority, { limit: 500 });
  assert.equal(pilot.limit, 100, 'hard cap must remain 100');
  assert.equal(pilot.selected_count, 100);
  assert.equal(pilot.activation_allowed, false);
  assert.equal(pilot.candidates.every((candidate) => candidate.activation_allowed === false), true);
  assert.equal(pilot.candidates.every((candidate) => candidate.pilot_status === 'CANDIDATE_ONLY_NOT_ACTIVE'), true);
  assert.equal(pilot.candidates.some((candidate) => candidate.part_number === '99999999999'), false);
  assert.equal(pilot.candidates[0].part_number, priority[0]);
});

test('Phase 131A supplier adapter only builds a tracking link for an explicitly authorised active program', () => {
  const mockProgram = {
    id: 'mock_supplier',
    network: 'MOCK',
    status: SUPPLIER_PROGRAM_STATUS.ACTIVE_AUTHORIZED,
    active: true,
    owner_authorization_required: true
  };
  const disabled = new SupplierFeedAdapter(mockProgram, {});
  assert.equal(disabled.enabled, false);
  assert.equal(disabled.normalizeCsv(buildCsv([csvRow()])).errors.includes('SUPPLIER_ADAPTER_DISABLED'), true);

  const noTemplate = new SupplierFeedAdapter(mockProgram, {
    ownerAuthorizationConfirmed: true,
    authorizedFeedUrl: 'https://feeds.example.test/authorized.csv'
  });
  assert.equal(noTemplate.enabled, true);
  assert.equal(noTemplate.buildTrackedLink('https://www.simon-profi-technik.de/item.html').reason, 'DEEPLINK_TEMPLATE_NOT_CONFIGURED');

  const active = new SupplierFeedAdapter(mockProgram, {
    ownerAuthorizationConfirmed: true,
    authorizedFeedUrl: 'https://feeds.example.test/authorized.csv',
    deeplinkTemplate: 'https://track.example.test/click?url={url}'
  });
  assert.equal(active.enabled, true);
  const parsed = active.normalizeCsv(buildCsv([csvRow()]));
  assert.equal(parsed.ok, true);
  assert.equal(parsed.records[0].activation_allowed, false);
  const link = active.buildTrackedLink('https://www.simon-profi-technik.de/stihl-mahkopf-autocut-27-2.html');
  assert.equal(link.valid, true);
  assert.ok(link.url.startsWith('https://track.example.test/click?url='));
  assert.ok(link.url.includes(encodeURIComponent('https://www.simon-profi-technik.de/stihl-mahkopf-autocut-27-2.html')));
  assert.equal(active.buildTrackedLink('http://insecure.example.test/item').valid, false);
});

test('Wave 10X: pending STIHL and ManoMano programs expose feed-mapping readiness without activation', () => {
  for (const id of ['stihl_official_affiliate_pending', 'manomano_de_pending']) {
    const program = getSupplierProgram(id);
    assert.ok(program);
    assert.equal(program.status, SUPPLIER_PROGRAM_STATUS.NEEDS_AUTHORIZATION);
    assert.equal(program.authorized, false);
    assert.equal(program.feed_url, null);
    assert.equal(program.feed_mapping_ready, true);
    for (const field of ['oem_part_number', 'ean_gtin', 'replacement_part_numbers', 'product_name', 'marketplace', 'delivery_country', 'authorized_affiliate_link', 'dedup']) {
      assert.ok(program.supported_feed_fields.includes(field));
    }
    const adapter = createSupplierAdapter(id, {
      ownerAuthorizationConfirmed: true,
      authorizedFeedUrl: 'https://feeds.example.test/not-yet-authorized.csv',
      deeplinkTemplate: 'https://track.example.test/click?url={url}'
    });
    assert.equal(adapter.enabled, false, 'pending programs stay disabled even when the owner supplies a URL');
    assert.equal(adapter.buildTrackedLink('https://shop.example.test/item').valid, false);
  }
});

test('Wave 10X: supplier CSV maps OEM, GTIN, replacements, marketplace, delivery country, affiliate link and dedup', () => {
  const headers = [
    'Product deeplink', 'Product name', 'Product description', 'Manufacturer',
    'Gross price', 'Currency', 'GTIN', 'AAN', 'OEM part number', 'Product image URL',
    'Product category', 'Availability', 'Delivery time', 'Replacement part numbers',
    'Marketplace', 'Delivery country', 'Affiliate link'
  ];
  const row = [
    'https://shop.example.test/stihl-part', 'STIHL Kettensäge Schnittschutz', 'Originalteil',
    'STIHL', '12.50', 'EUR', '4006381333931', '40028202302', '40028202302',
    'https://shop.example.test/img.jpg', 'Ersatzteile', 'Auf Lager', '2-4 Werktage',
    '1122 123 4500, 11221234500', 'ManoMano DE', 'DE', 'https://partner.example.test/click?id=123'
  ];
  const row2 = [...row];
  row2[14] = 'ManoMano DE';
  row2[15] = 'DE';
  const csv = buildCsv([row, row2], headers);
  const result = parseAdcellCsvFeed(csv, { programId: 'manomano_de_pending' });
  assert.equal(result.ok, true);
  assert.equal(result.records.length, 1, 'identical feed rows are deduplicated');
  assert.equal(result.duplicate_count, 1);
  const record = result.records[0];
  assert.equal(record.oem_part_number, '40028202302');
  assert.equal(record.ean, '4006381333931');
  assert.equal(record.gtin, '4006381333931');
  assert.deepEqual(record.replacement_part_numbers, ['11221234500']);
  assert.equal(record.replacement_direction_verified, false, 'feed replacements are not treated as proven direction');
  assert.equal(record.marketplace, 'manomano.de');
  assert.equal(record.delivery_country, 'DE');
  assert.equal(record.nl_delivery_proven, false);
  assert.equal(record.de_delivery_proven, false);
  assert.equal(record.supplier_affiliate_link, 'https://partner.example.test/click?id=123');
  assert.equal(record.tracking_url, null);
  assert.equal(record.activation_allowed, false);
  assert.ok(record.dedup_key.includes('manomano_de_pending|part:40028202302|manomano.de|de'));
  assert.equal(dedupeSupplierFeedRecords(result.records).duplicate_count, 0);
  const linked = linkSupplierRecordsToCatalog(result.records, ['40028202302', '11111111111']);
  assert.equal(linked.activation_allowed, false);
  assert.equal(linked.matched_count, 1);
  assert.equal(linked.matched_records[0].catalog_part_match, true);
  assert.equal(linked.matched_records[0].compatibility_lookup, 'EXISTING_CATALOG_FITMENT_DATABASE');
  assert.equal(linked.matched_records[0].activation_allowed, false);
  const unmatched = linkSupplierRecordsToCatalog(result.records, ['11111111111']);
  assert.equal(unmatched.matched_count, 0);
  assert.equal(unmatched.unmatched_records[0].compatibility_lookup, 'EXACT_CATALOG_PART_REQUIRED');
});
