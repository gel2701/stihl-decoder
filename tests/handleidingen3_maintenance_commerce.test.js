import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.AMAZON_DIRECT_ASIN_ENABLED = 'true';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(rootDir, rel), 'utf8'));

const maintenance = readJson('data/maintenance_commerce.json');
const reconciliation = readJson('data/official_manual_reconciliation.json');
const extraction = readJson('data/official_maintenance_extraction.json');
const catalog = readJson('data/parts_catalog.json');
const registry = readJson('data/official_manuals_registry.json');

const { renderModelPageHtml } = await import('../src/components/ModelPageTemplate.js');
const { renderGermanModelPage } = await import('../src/components/de/GermanPages.js');
const { renderPublicPassportHtml } = await import('../src/components/PublicPassportTemplate.js');
const { renderMaintenancePartsSection, buildMaintenancePassportData, getMaintenanceCommerceModel } = await import('../src/components/MaintenanceParts.js');
const { DE_PILOT_MODELS } = await import('../src/i18n/dePublication.js');

const db = readJson('data/stihl_database.json');
db.public_evidence = readJson('data/public_evidence_facts.json');
db.verified_specifications = readJson('data/verified_technical_specifications_registry.json');
const bySlug = Object.fromEntries(db.models.map((m) => [String(m.slug).toLowerCase(), m]));
const catalogNumbers = new Set((catalog.parts || []).map((p) => p.part_number));

function extractSection(html) {
  return (html.match(/<section[^>]*data-maintenance-parts-section="true"[\s\S]*?<\/section>/) || [''])[0];
}
function visibleText(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

test('maintenance extraction covers the target models with exact document and page evidence', () => {
  assert.equal(maintenance.counts.models_with_section, 45);
  assert.equal(maintenance.counts.items_total, 112);
  assert.equal(maintenance.counts.items_with_proven_parts, 102);
  assert.equal(maintenance.counts.proven_part_model_relations, 166);
  assert.equal(maintenance.counts.unique_proven_parts, 51);
  assert.equal(maintenance.counts.intervals_total, 82);
  assert.equal(maintenance.counts.parts_with_any_direct_offer, 36);
  for (const [slug, model] of Object.entries(maintenance.models)) {
    for (const item of model.items || []) {
      assert.ok(item.manual?.document_id, `${slug}:${item.key} has a document`);
      assert.ok(Number.isInteger(item.manual?.page) && item.manual.page > 0, `${slug}:${item.key} has a manual page`);
      assert.ok(item.manual?.page_url && item.manual.page_url.includes(`#page=${item.manual.page}`), `${slug}:${item.key} has a page link`);
      assert.ok(item.manual?.revision || item.manual?.revision_status === 'NOT_STATED_IN_PDF', `${slug}:${item.key} has a revision status`);
      if (item.relation_status === 'EXPLICIT_PART_AND_MODEL') {
        assert.ok((item.parts || []).length > 0, `${slug}:${item.key} has proven parts`);
        for (const part of item.parts) {
          assert.ok(catalogNumbers.has(part.part_number), `${part.part_number} exists in the canonical catalog`);
          assert.ok(['MODEL_WIDE', 'VARIANT'].includes(part.variant_scope));
        }
      } else {
        assert.equal(item.relation_status, 'SPEC_ONLY');
        assert.equal((item.parts || []).length, 0);
      }
      if (item.key === 'spark_plug') {
        assert.ok(!/authorized|always press|van STIHL/i.test(item.spec || ''), `${slug} has no warning prose as spark plug spec`);
      }
    }
  }
  // Priority models: available documentation is published, 044 is honestly NEEDS_EVIDENCE.
  for (const slug of ['ms-170', 'ms-230', 'ms-261', 'fs-131', 'hs-82-r']) {
    assert.ok(getMaintenanceCommerceModel(slug), `${slug} has maintenance data`);
  }
  const skipped044 = maintenance.skipped_models.find((s) => s.slug === '044');
  assert.ok(skipped044, '044 is recorded as skipped');
  assert.equal(skipped044.reason, 'NO_TEXT_MAINTENANCE_SECTION');
  assert.equal(getMaintenanceCommerceModel('044'), null);
  const skippedBr600 = maintenance.skipped_models.find((s) => s.slug === 'br-600');
  assert.ok(skippedBr600);
  assert.equal(skippedBr600.reason, 'NO_TEXT_MAINTENANCE_SECTION');
  // fs-130 has no approved plug types in its manual; no invented spec may be shown.
  const fs130 = maintenance.models['fs-130'];
  assert.equal((fs130.items || []).some((i) => i.key === 'spark_plug'), false);
  assert.ok((fs130.intervals || []).length > 0);
});

test('phase 1 reconciliation explains counts at record level without changing data', () => {
  assert.equal(reconciliation.original_phase1.conflicts_total, 104);
  assert.equal(reconciliation.original_phase1.conflicts_resolved, 68);
  assert.equal(reconciliation.original_phase1.conflicts_remaining, 36);
  assert.equal(reconciliation.remaining_conflicts.total, 68);
  assert.equal(reconciliation.remaining_conflicts.models_with_remaining, 51);
  assert.equal(reconciliation.remaining_conflicts.phase1_remaining, 36);
  assert.equal(reconciliation.remaining_conflicts.new_since_phase1, 32);
  assert.equal(reconciliation.remaining_conflicts.new_since_phase1_models, 27);
  assert.equal(reconciliation.remaining_conflicts.records.length, 68);
  assert.equal(reconciliation.remaining_conflicts.records.filter((r) => r.in_phase1).length, 36);
  assert.equal(reconciliation.resolved_conflicts.total, 80);
  assert.equal(reconciliation.resolved_conflicts.records.length, 80);
  assert.equal(reconciliation.resolved_conflicts.by_status.RESOLVED_APPROVED_OPTIONS, 44);
  assert.equal(reconciliation.resolved_total_discrepancy.conflict_summary_total, 81);
  assert.equal(reconciliation.resolved_total_discrepancy.latest_authoritative_total, 80);
  assert.equal(reconciliation.canonical_machines_and_pages.canonical_machines_matched_to_model_pages, 259);
  assert.equal(reconciliation.canonical_machines_and_pages.unique_model_pages, 249);
  assert.equal(reconciliation.canonical_machines_and_pages.pages_with_multiple_machine_names, 10);
  assert.equal(reconciliation.canonical_machines_and_pages.registry_only_machines_without_model_page, 503);
  assert.equal(reconciliation.specification_scope.variant_bound.enrichment_withheld[0].slug, 'hl-145');
  assert.equal(reconciliation.specification_scope.variant_bound.enrichment_withheld[0].field, 'weight_kg');
  assert.deepEqual(reconciliation.specification_scope.variant_bound.enrichment_withheld[0].candidate_values, [1.4, 1.8, 1.9]);
  assert.ok(reconciliation.specification_scope.variant_bound.maintenance_part_refs_variant_scoped > 0);
  assert.ok(reconciliation.specification_scope.model_wide.total_published_field_records >= 1150);
  // Registry and enrichment remain intact record counts.
  assert.equal(Object.keys(registry.model_pages).length, 249);
  assert.equal(Object.keys(extraction.models).length, 51);
});

test('Dutch model pages show the compact maintenance section with proven parts, manual pages and market-valid direct buttons', () => {
  const expectations = {
    'ms-170': { items: ['spark_plug', 'air_filter', 'guide_bar'], parts: ['00004007000', '11104007005', '11301240800', '30050003905'] },
    'ms-230': { items: ['spark_plug', 'air_filter', 'chain', 'guide_bar'], parts: ['11104007005', '11231201650', '36360000050', '30050004805'] },
    'ms-261': { items: ['spark_plug', 'air_filter'], parts: ['00004007000', '11411201600'] },
    'fs-131': { items: ['air_filter', 'mowing_head', 'spark_plug', 'lubrication'], parts: ['41801410300', '40027102169', '40028202302'] },
    'hs-82-r': { items: ['spark_plug', 'cutting_blade', 'lubrication'], parts: ['00004007011', '42377106053', '42377106054'] },
    'fs-450': { items: ['spark_plug', 'mowing_head', 'air_filter'], parts: ['00004007000', '40037102115', '41281410310'] }
  };
  for (const [slug, expected] of Object.entries(expectations)) {
    const html = renderModelPageHtml(bySlug[slug], db);
    const section = extractSection(html);
    assert.ok(section, `${slug} renders maintenance section`);
    assert.match(section, /<h2[^>]*>Onderhoud en passende onderdelen<\/h2>/);
    const items = [...section.matchAll(/data-maintenance-item="([^"]+)"/g)].map((m) => m[1]);
    for (const item of expected.items) assert.ok(items.includes(item), `${slug} item ${item}`);
    const parts = [...section.matchAll(/data-maintenance-part="(\d+)"/g)].map((m) => m[1]);
    for (const part of expected.parts) assert.ok(parts.includes(part), `${slug} part ${part}`);
    assert.match(section, /data-maintenance-manual-link="true"/);
    assert.match(section, /data-maintenance-interval="/);
    assert.doesNotMatch(section, /data-offer-group="search"/, `${slug} has no search fallback buttons`);
    // Every buy button in the section is direct, market-valid, tagged and min 44px.
    for (const match of section.matchAll(/<a\s+href="([^"]+)"[^>]*rel="sponsored nofollow noopener"[^>]*>/g)) {
      const href = match[1].replace(/&amp;/g, '&');
      assert.match(href, /^https:\/\/(amazon\.nl|ebay\.nl)\//, `${slug} NL button stays on NL marketplace: ${href}`);
      assert.match(href, /(?:[?&]tag=|campid=)/, `${slug} NL button keeps affiliate tag: ${href}`);
      assert.match(match[0], /min-h-\[44px\]/, `${slug} button is at least 44px`);
    }
    // Manual links point to official STIHL PDFs with page anchors.
    for (const match of section.matchAll(/data-maintenance-manual-link="true"[^>]*/g)) {
      assert.match(match[0], /data-manual-page="\d+"/);
    }
  }
  // HS 82 R spark plug and blade set are variant-scoped and visible on the exact variant page.
  const hs = extractSection(renderModelPageHtml(bySlug['hs-82-r'], db));
  assert.match(hs, /data-maintenance-variant-scope="VARIANT"/);
  assert.match(hs, /Uitvoeringsspecifiek/);
  assert.match(visibleText(hs), /NGK CMR ?6 ?H/i);
  // 044 (priority evaluation model) has no publishable text layer and no fabricated section.
  const html044 = renderModelPageHtml(bySlug['044'], db);
  assert.equal(extractSection(html044), '');
});

test('German model pages render a fully German maintenance section with DE-market direct buttons only', () => {
  const deSlugs = new Set(DE_PILOT_MODELS.map((x) => String(x.slug).toLowerCase()));
  for (const slug of ['ms-170', 'ms-230', 'ms-261', 'hs-82-r', 'fs-450', 'bg-86']) {
    assert.ok(deSlugs.has(slug), `${slug} is a published DE model`);
    const html = renderGermanModelPage(bySlug[slug], db);
    const section = extractSection(html);
    assert.ok(section, `${slug} DE renders maintenance section`);
    assert.match(section, /data-maintenance-locale="de"/);
    assert.match(section, /<h2[^>]*>Wartung und passende Teile<\/h2>/);
    assert.match(section, /id="wartung-und-passende-teile"/);
    const text = visibleText(section);
    const dutch = text.match(/\b(?:onderhoud\w*|luchtfilter|zaagketting|zaagblad|handleiding|bewezen|uitvoering|bedrijfsuren|snijmessen|maaikop|brandstof\w*|smeerpunt)\b/gi) || [];
    assert.deepEqual(dutch, [], `${slug} DE visible text contains no Dutch words: ${dutch.join(',')}`);
    assert.match(text, /Zündkerze|Luftfilter|Sägekette|Führungsschiene|Mähkopf|Schneidmesser/);
    for (const match of section.matchAll(/<a\s+href="([^"]+)"[^>]*rel="sponsored nofollow noopener"[^>]*>/g)) {
      const href = match[1].replace(/&amp;/g, '&');
      assert.match(href, /^https:\/\/(amazon\.de|ebay\.de)\//, `${slug} DE button stays on DE marketplace: ${href}`);
      assert.match(href, /(?:[?&]tag=|campid=)/, `${slug} DE button keeps affiliate tag`);
    }
    assert.match(section, /\/de\/ersatzteil\/\d+\//);
  }
  // ms-170 has no NL-only direct button leaking into DE and no NL delivery claim.
  const section = extractSection(renderGermanModelPage(bySlug['ms-170'], db));
  assert.doesNotMatch(section, /amazon\.nl|ebay\.nl/);
  // fs-131 is not DE-published; no DE section from the shared component call.
  const bareDe = renderMaintenancePartsSection({ model: bySlug['fs-131'], locale: 'de-DE', mode: 'model_page' });
  assert.match(bareDe, /Wartung und passende Teile/);
  assert.doesNotMatch(visibleText(bareDe), /\b(?:Luchtfilter|Zaagketting|Handleiding)\b/);
});

test('machine passport uses known model and variant, separates uncertainty and keeps the public passport note', () => {
  const model = bySlug['ms-170'];
  const knownRecord = {
    share_id: 'test-ms170',
    payload_json: JSON.stringify({
      model_slug: 'ms-170',
      model_name: 'MS 170',
      variant: 'C',
      serial_status: 'SERIAL_UNVERIFIED',
      owner_declared_year: 2019
    })
  };
  const knownHtml = renderPublicPassportHtml(knownRecord, db);
  const knownSection = extractSection(knownHtml);
  assert.ok(knownSection);
  assert.match(knownSection, /data-maintenance-mode="passport"/);
  assert.match(knownHtml, /Een officiële STIHL-handleiding bevestigt alleen model- en technische gegevens/);
  assert.match(visibleText(knownSection), /Een modelhandleiding bevestigt geen individueel bouwjaar, serienummer of eigendom\./);
  assert.match(knownSection, /data-maintenance-part="11301240800"/);
  assert.match(knownSection, /rel="sponsored nofollow noopener"/);
  assert.match(knownHtml, /Onderhoud &amp; reparaties/);
  assert.match(knownHtml, /Gedocumenteerde basisspecificaties/);

  // HS 82 R passport: unknown/unconfirmed variant holds back variant-scoped items.
  const unconfirmed = {
    share_id: 'test-hs82',
    payload_json: JSON.stringify({
      model_slug: 'hs-82-r',
      model_name: 'HS 82 R',
      variant: 'R',
      variant_unconfirmed: true,
      serial_status: 'SERIAL_UNVERIFIED'
    })
  };
  const unconfirmedSection = extractSection(renderPublicPassportHtml(unconfirmed, db));
  assert.ok(unconfirmedSection);
  assert.doesNotMatch(unconfirmedSection, /data-maintenance-item="cutting_blade"/);
  assert.doesNotMatch(unconfirmedSection, /42377106053/);
  assert.match(unconfirmedSection, /data-maintenance-uncertainty="true"/);
  assert.match(unconfirmedSection, /Alleen modelbrede onderhoudsgegevens worden getoond/);
  assert.match(unconfirmedSection, /data-maintenance-item="lubrication"/);

  const confirmed = {
    share_id: 'test-hs82b',
    payload_json: JSON.stringify({
      model_slug: 'hs-82-r',
      model_name: 'HS 82 R',
      variant: 'R',
      serial_status: 'SERIAL_UNVERIFIED'
    })
  };
  const confirmedSection = extractSection(renderPublicPassportHtml(confirmed, db));
  assert.match(confirmedSection, /data-maintenance-item="cutting_blade"/);
  assert.match(confirmedSection, /42377106053/);
  assert.match(confirmedSection, /Uitvoering R: variantgebonden onderhoudsgegevens zijn meegenomen waar bewezen/);

  const payload = buildMaintenancePassportData({ slug: 'hs-82-r', locale: 'nl-NL', variant: 'R' });
  assert.equal(payload.available, true);
  assert.ok(payload.items.some((i) => i.key === 'cutting_blade'));
  assert.equal(payload.model_name, 'HS 82 R');
  assert.match(payload.model_href, /\/stihl\/hs-82-r\/$/);
  const dePayload = buildMaintenancePassportData({ slug: 'ms-230', locale: 'de-DE', market: 'DE' });
  assert.match(dePayload.title, /Wartung und passende Teile/);
  assert.ok(dePayload.items.every((i) => i.manual?.page_url));
  assert.ok(dePayload.items.some((i) => i.parts.some((p) => p.offers.length > 0)));
});

test('passport API payload respects variant scope and does not add fallback or invalid offers', () => {
  const unknownVariant = buildMaintenancePassportData({ slug: 'hs-82-r', locale: 'nl-NL', variant: '' });
  assert.equal(unknownVariant.items.some((i) => i.variant_scope === 'VARIANT'), false);
  assert.ok(unknownVariant.uncertainty.some((u) => /Niet vastgesteld/.test(u)));
  const baseModel = buildMaintenancePassportData({ slug: 'ms-170', locale: 'nl-NL', variant: 'C' });
  assert.ok(baseModel.items.length > 0);
  assert.ok(baseModel.uncertainty.some((u) => /Een modelhandleiding bevestigt geen individueel bouwjaar/.test(u)));
  assert.equal(baseModel.items.some((i) => i.parts.some((p) => p.offers.some((o) => /amazon\.de|ebay\.de/.test(o.marketplace || o.url)))), false);
  // A model without maintenance data returns an empty, non-error payload.
  const none = buildMaintenancePassportData({ slug: '044', locale: 'nl-NL' });
  assert.equal(none.available, false);
  assert.deepEqual(none.items, []);
});

test('existing affiliate registries are untouched and every proven buyable part is visible on NL, DE or both', () => {
  const amazon = readJson('data/affiliate/verified_amazon_registry.json');
  const ebay = readJson('data/affiliate/ebay_offers.json');
  const activeAmazon = (amazon.offers || amazon.items || Object.values(amazon)).filter((o) => o && (o.status === 'ACTIVE' || o.registry_status === 'ACTIVE' || o.active === true));
  assert.ok(activeAmazon.length >= 3400, 'existing Amazon ACTIVE registry is preserved');
  assert.ok(Object.keys(ebay.offers || ebay).length > 10000, 'existing eBay offer registry is preserved');

  // Every part with at least one ACTIVE offer in the snapshot is rendered on a model page
  // (site-wide, not merely in the builder data).
  const buyable = new Set();
  for (const model of Object.values(maintenance.models)) {
    for (const item of model.items || []) {
      for (const part of item.parts || []) {
        if (part.offer_snapshot && (part.offer_snapshot.NL > 0 || part.offer_snapshot.DE > 0)) buyable.add(part.part_number);
      }
    }
  }
  const rendered = new Set();
  for (const [slug, modelData] of Object.entries(maintenance.models)) {
    const model = bySlug[slug];
    if (!model) continue;
    const nl = extractSection(renderModelPageHtml(model, db));
    for (const m of nl.matchAll(/data-maintenance-part="(\d+)"[^>]*data-direct-offer="true"/g)) rendered.add(m[1]);
    const de = extractSection(renderGermanModelPage(model, db));
    for (const m of de.matchAll(/data-maintenance-part="(\d+)"[^>]*data-direct-offer="true"/g)) rendered.add(m[1]);
  }
  for (const pn of buyable) assert.ok(rendered.has(pn), `${pn} has a visible direct buy button on a model page`);
});
