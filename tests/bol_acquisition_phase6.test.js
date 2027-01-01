import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  evaluateBolCandidate,
  hasExplicitModelCompatibilityStatement,
  BOL_STATUSES
} from '../src/affiliate/BolOfferVerifier.js';

test('BolOfferVerifier normalizes evident STHIL transposition typo when STIHL model codes are present and preserves original text', () => {
  const title = 'Zaagketting geschikt voor STHIL MS162,MS017,MS170,MS171,MS172 (1,1 mm groefbreedte- 44 aandrijfschakels)';
  assert.equal(hasExplicitModelCompatibilityStatement(title), true);

  const result = evaluateBolCandidate({
    part_number: null,
    compatibility_mode: 'EXPLICIT_MODEL_COMPATIBILITY',
    bol_product_id: '9300000397002032',
    product_url: 'https://www.bol.com/nl/nl/p/zaagketting-geschikt-voor-sthil-ms162-ms017-ms170-ms171-ms172/9300000397002032/',
    title,
    description: 'Technische specificaties: Lengte: 30 cm, Aantal schakels: 44, Steek: 3/8, Schakeldikte: 1.1 mm (0.043”).',
    brand: 'Merkloos / Sans marque',
    product_type: 'Zaagketting',
    ships_to_nl: true,
    shipping_evidence_nl: 'Bol.com NL productpagina (google:browse): Voor 23:59 uur besteld, donderdag in huis, Verkoop door Etharelle, verstuurd door bol, knop In winkelwagen, EUR 16,50',
    last_shipping_verified_nl: '2027-01-01T18:05:00.000Z',
    observed_at: '2027-01-01T18:05:00.000Z'
  });

  assert.equal(result.status, BOL_STATUSES.ACTIVE);
  assert.equal(result.match_basis, 'EXPLICIT_MODEL_COMPATIBILITY');
  assert.equal(result.part_number, null);
  assert.equal(result.oem_equivalent_proven, false);
  assert.equal(result.compatibility_evidence_text.includes('STHIL'), true);
  assert.equal(result.mentioned_models.includes('MS 170'), true);
});

test('BolOfferVerifier does not generalize STHIL normalization to conflicting brands or missing model codes', () => {
  assert.equal(hasExplicitModelCompatibilityStatement('Zaagketting geschikt voor STHIL kettingzaag'), false);
  assert.equal(hasExplicitModelCompatibilityStatement('Zaagketting geschikt voor Husqvarna en STHIL MS170'), false);
});
