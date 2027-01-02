// Replay this round against the canonical catalog and existing Bol verifier.
// By default check the committed results. --apply is only for the original baseline.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { PartNormalizer } from '../src/parts/PartNormalizer.js';
import { evaluateBolCandidate } from '../src/affiliate/BolOfferVerifier.js';
import { mergeBolOffersIntoStore, saveBolOfferStore, bolOfferKey } from '../src/affiliate/BolOfferStore.js';
import { buildProductionSnapshot, assessProductionSnapshot } from '../src/affiliate/ProductionAdmission.js';

const dir = 'output/bol/round_20270102/';
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const save = (file, data) => fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
const storePath = 'data/affiliate/bol_offers.json';
const handoffPath = 'output/bol/ux2_bol_handoff.json';
const store = read(storePath);
const handoff = read(handoffPath);
const inputs = read(dir + 'verified_inputs.json');
const catalogByPart = new Map(read('data/parts_catalog.json').parts.map(row =>
  [PartNormalizer.normalizePartNumber(row.part_number), row]));
const catalogPartSet = new Set(catalogByPart.keys());
const snapshot = buildProductionSnapshot(read(dir + 'baseline.json'));
const apply = process.argv.includes('--apply');
const existing = store.offers.filter(o => o.status === 'ACTIVE');
const records = inputs.map(input => {
  const result = evaluateBolCandidate(input, { catalogPartSet, catalogByPart });
  const id = input.bol_product_id;
  assert.equal(result.bol_product_id, id);
  assert.equal(result.status, id === '9300000230289971' ? 'UNAVAILABLE' : 'ACTIVE',
    JSON.stringify([id, result.missing_evidence, result.rejection_reasons]));
  assert.equal(result.part_number, input.part_number);
  assert.equal(result.oem_equivalent_proven, Boolean(input.part_number));
  if (!input.part_number) {
    assert.equal(result.match_basis, 'EXPLICIT_MODEL_COMPATIBILITY');
    assert.ok(result.mentioned_models.length > 0);
  }
  if (input.brand === 'RNtools') assert.ok(!result.mentioned_models.some(m => m.startsWith('MM ')));
  assert.equal(new URL(result.affiliate_url).searchParams.get('s'), '1573864');
  assert.equal(new URL(result.affiliate_url).searchParams.get('url'), input.product_url);
  return { ...result, seller_name: input.seller_name ?? null, technical_specs: input.technical_specs ?? null,
    listing_source: input.listing_source ?? input.product_url, description_source: input.description_source ?? null };
});
assert.equal(records.length, new Set(records.map(r => r.bol_product_id)).size);
const active = records.filter(r => r.status === 'ACTIVE');
const model = active.filter(r => !r.part_number);
const parts = active.filter(r => r.part_number);
const deferred = handoff.scaleup_round_summary.deferred_for_contract_test_alignment;
const oldIds = new Set([...deferred.bol_product_ids, deferred.part_11400074101_service_kit_11.bol_product_id]);
const resolved = records.filter(r => oldIds.has(r.bol_product_id));
assert.equal(resolved.length, 15);
const pn = [...new Set(parts.map(o => o.part_number))].sort();
assert.ok(snapshot.delivery_parts);
const metrics = {
  new_active: active.length, model_only: model.length, part_offers: parts.length, distinct_parts: pn.length,
  existing_global: pn.filter(p => snapshot.parts.has(p)),
  first_global: pn.filter(p => !snapshot.parts.has(p)),
  first_nl: pn.filter(p => !snapshot.delivery_parts.get(p)?.has('nl')),
  deferred_active: resolved.filter(r => r.status === 'ACTIVE').length
};
if (apply) {
  assert.ok(assessProductionSnapshot(snapshot).reliable);
  assert.equal(existing.length, 129);
  assert.ok(records.every(r => !existing.some(e => e.bol_product_id === r.bol_product_id)));
  const now = new Date().toISOString();
  const merged = mergeBolOffersIntoStore(store, records, now).store;
  assert.equal(merged.offers.filter(o => o.status === 'ACTIVE').length, existing.length + active.length);
  assert.deepEqual(merged.offers.filter(o => existing.includes(o)), existing);
  const placement = r => ({
    store_key: bolOfferKey(r), bol_product_id: r.bol_product_id, part_number: r.part_number,
    match_basis: r.match_basis, oem_equivalent_proven: r.oem_equivalent_proven,
    product_type: r.product_type, title: r.title, mentioned_models: r.mentioned_models,
    technical_specs: r.technical_specs, brand: r.brand, oem_brand_classification: r.oem_brand_classification,
    package_class: r.package_class, package_quantity: r.package_quantity,
    product_url: r.product_url, affiliate_url: r.affiliate_url
  });
  handoff.round_20270102 = {
    generated_at: now, branch: 'feat/bol-acquisitie-20270102', base_commit: read(dir + 'baseline.json').commit,
    market: 'NL', button: 'Koop bij Bol', site_id: '1573864', tracking_format: 'TXL',
    public_status: 'VERIFY_AFTER_DEPLOY',
    notes: [
      'Controleer de exacte uitvoering en maat in de titel bij weergave van modelaanbiedingen. Geen OEM-koppeling afleiden.',
      'Voor 9300000240481519 en 9300000234796235 bestaande NEEDS_EVIDENCE op persistent volume na deploy controleren.',
      'Service Kit 11 niet plaatsen. De eigen productpagina meldt Niet leverbaar.'
    ],
    metrics, deferred_resolution: resolved.map(r => ({bol_product_id: r.bol_product_id, status: r.status})),
    new_model_offers: model.map(placement), new_oem_offers: parts.map(placement)
  };
  saveBolOfferStore(merged, storePath);
  save(handoffPath, handoff);
} else {
  assert.deepEqual(handoff.round_20270102.metrics, metrics);
  for (const r of records) {
    const matches = store.offers.filter(o => o.bol_product_id === r.bol_product_id);
    assert.equal(matches.length, 1);
    for (const key of Object.keys(r)) assert.deepEqual(matches[0][key], r[key], bolOfferKey(r) + ' ' + key);
  }
}
console.log(metrics);
