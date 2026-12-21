#!/usr/bin/env node
/**
 * Phase 133 — reproducible, read-only evidence builders.
 *
 * Writes the evidence artifacts under output/phase133/ used by
 * PHASE133_ALWAYS_ON_AFFILIATE_GROWTH_REPORT.md. It performs no network calls,
 * no eBay/Amazon requests, no imports and no store writes.
 *
 * Usage: node scripts/phase133_audits.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';
import { buildSupplierConnectionPlan, SUPPLIER_PROGRAM_STATUS } from '../src/affiliate/SupplierFeedAdapter.js';
import { getAllIndexablePartsList, MAX_WAVE7_COHORT_SIZE } from '../src/seo/PartIndexationRegistry.js';
import { PartCatalogResolver } from '../src/parts/PartCatalogResolver.js';
import { PartNormalizer } from '../src/parts/PartNormalizer.js';
import { getSafeModelSlug } from '../src/publicationRules.js';

const outDir = path.join(projectRoot, 'output', 'phase133');
fs.mkdirSync(outDir, { recursive: true });
const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(projectRoot, rel), 'utf8'));
const writeJson = (name, value) => {
  const target = path.join(outDir, name);
  fs.writeFileSync(target, JSON.stringify(value, null, 2) + '\n', 'utf8');
  console.log(`wrote ${path.relative(projectRoot, target)}`);
};
const norm = (value) => String(value || '').replace(/[^0-9]/g, '');

// ---------------------------------------------------------------------------
// 1. eBay resume plan (no API calls)
// ---------------------------------------------------------------------------
function buildEbayResumePlan() {
  const selection = readJson('output/phase132/phase132_batch_selection.json');
  const acquisition = readJson('output/phase132/ebay_acquisition.json');
  const checkpointsDir = path.join(projectRoot, selection.checkpoint_dir || 'output/phase132/checkpoints');
  const rows = selection.selected || [];
  const states = rows.map((row, index) => {
    const part = norm(row.part_number);
    const cpPath = path.join(checkpointsDir, `${part}.json`);
    let cp = null;
    if (fs.existsSync(cpPath)) {
      try { cp = JSON.parse(fs.readFileSync(cpPath, 'utf8')); } catch { cp = null; }
    }
    return {
      order: index + 1,
      part_number: part,
      part_name: row.part_name_normalized || row.part_name || null,
      priority_band: row.priority_band || null,
      resumed_from_phase: row.resumed_from_phase || null,
      gsc_rank: row.gsc_rank ?? null,
      gsc_impressions: row.gsc_impressions ?? null,
      checkpoint_found: Boolean(cp),
      checkpoint_complete: cp?.complete === true,
      checkpoint_status: cp?.status || null,
      decision: cp?.decision || null
    };
  });
  const complete = states.filter((s) => s.checkpoint_complete);
  const open = states.filter((s) => !s.checkpoint_complete);
  const resumedOpen = open.filter((s) => s.resumed_from_phase === '130');
  const batchSize = 150;
  const batches = [];
  for (let i = 0; i < open.length; i += batchSize) {
    const chunk = open.slice(i, i + batchSize);
    batches.push({
      batch_id: `batch_${String(batches.length + 1).padStart(2, '0')}`,
      order_from: chunk[0].order,
      order_to: chunk[chunk.length - 1].order,
      parts: chunk.length,
      first_part_numbers: chunk.slice(0, 5).map((s) => s.part_number),
      includes_resumed_phase130_open: chunk.some((s) => s.resumed_from_phase === '130')
    });
  }
  const quotaBefore = acquisition.quota_before || {};
  const browse = Array.isArray(quotaBefore.browse)
    ? quotaBefore.browse.find((b) => b.resource === 'buy.browse') || quotaBefore.browse[0]
    : null;
  const reserve = Number(acquisition.reserve_calls) || 120;
  const remaining = browse ? Number(browse.remaining) : null;
  const usable = remaining === null ? null : Math.max(0, remaining - reserve);
  const estimatedQueriesPerPart = 4;
  return {
    schema_version: 'phase133-ebay-resume-plan-v1',
    generated_at: new Date().toISOString(),
    network_calls: 0,
    affiliate_links_opened: false,
    quota: {
      measured_at: quotaBefore.measured_at || null,
      source: quotaBefore.source || null,
      limit: browse?.limit ?? null,
      remaining,
      reserve_calls: reserve,
      usable_calls: usable,
      reset_at: browse?.reset || null,
      blocked_until_reset: usable === 0,
      last_recorded_calls_this_invocation: acquisition.calls_this_invocation?.total ?? null
    },
    selection: {
      selected_count: rows.length,
      checkpoint_dir: path.relative(projectRoot, checkpointsDir),
      completed_checkpoints: complete.length,
      open_checkpoints: open.length,
      open_resumed_phase130: resumedOpen.length,
      open_new_phase132: open.filter((s) => s.resumed_from_phase !== '130').length,
      gsc_priority_a_open: open.filter((s) => s.priority_band === 'A').length
    },
    priority_order: {
      rule: 'Bestaande selection order: 14 hervatte Priority D (phase130) eerst, daarna 1.000 fase132 Priority D in geselecteerde volgorde.',
      first_14_open: resumedOpen.map((s) => ({ order: s.order, part_number: s.part_number, part_name: s.part_name }))
    },
    resume_plan: {
      batch_size: batchSize,
      batches,
      estimated_calls_all_open_at_4_queries_per_part: open.length * estimatedQueriesPerPart,
      projected_usable_after_reset: browse?.limit != null ? Math.max(0, Number(browse.limit) - reserve) : null,
      projected_fits_after_reset_budget: browse?.limit != null ? open.length * estimatedQueriesPerPart <= Math.max(0, Number(browse.limit) - reserve) : null,
      fits_current_budget: usable === null ? null : open.length * estimatedQueriesPerPart <= usable,
      checkpoint_reuse: 'scripts/phase132_ebay_acquisition.mjs leest output/phase132/checkpoints en slaat voltooide checkpoints over; geen bestaande checkpoint wordt verwijderd of opnieuw bevraagd.',
      resume_after_reset_command: 'EBAY_ENABLED=true node scripts/phase132_ebay_acquisition.mjs --batch 1 --size 150 --reserve 120 --max-calls 3600',
      single_batch_note: '--batch N selecteert subbatch N op basis van de bestaande selectie; elke run schrijft de bijgewerkte checkpoints en een batchdocument weg.',
      no_api_calls_while_blocked: true
    },
    states_summary: {
      by_band: states.reduce((acc, s) => {
        const key = s.priority_band || 'UNKNOWN';
        acc[key] = (acc[key] || 0) + 1;
        return acc;
      }, {}),
      by_resumed_phase: states.reduce((acc, s) => {
        const key = s.resumed_from_phase || '132';
        acc[key] = (acc[key] || 0) + 1;
        return acc;
      }, {})
    },
    states_file: 'output/phase133/ebay_checkpoint_states.json'
  };
}

// ---------------------------------------------------------------------------
// 2. Knowledge bank / open evidence missing matrix
// ---------------------------------------------------------------------------
function buildKnowledgeMatrix() {
  const ledger = readJson('data/affiliate/needs_evidence_candidates.json');
  const items = Object.values(ledger.items || {});
  const open = items.filter((item) => item?.recovery?.status === 'OPEN');
  const kbAccess = readJson('output/phase132/knowledge_bank_access.json');
  const kbAttempt = readJson('output/phase132/kb_offline_attempt.json');
  const supplemental = readJson('data/knowledge_bank_supplemental.json');
  const kbDocumentaryParts = new Set(
    (supplemental.supplemental_documentary_fitments || []).map((f) => norm(f.part_number)).filter(Boolean)
  );
  for (const p of (supplemental.outside_catalog_documentary_parts || [])) {
    if (p?.part_number) kbDocumentaryParts.add(norm(p.part_number));
  }

  const classify = (item) => {
    const missing = Array.isArray(item.evidence_missing) ? item.evidence_missing : [];
    const blocker = item.blocking_reason || 'UNKNOWN';
    const categories = [];
    if (missing.includes('LISTING_MPN') || blocker.startsWith('PRODUCT_IDENTITY') || blocker === 'CONFLICTING_MPN') {
      categories.push('LISTING_MPN_OR_PRODUCT_IDENTITY');
    }
    if (missing.includes('MODEL_COMPATIBILITY_CORROBORATION') || blocker.startsWith('PRODUCT_IDENTITY')) {
      categories.push('MODEL_COMPATIBILITY_CORROBORATION');
    }
    if (missing.includes('SHIPPING_TO_NL') || missing.includes('SHIPPING_TO_DE') || blocker === 'SHIPPING_NOT_CONFIRMED') {
      categories.push('MARKET_SHIPPING_PROOF');
    }
    if (missing.includes('BRAND') || String(item.evidence?.brand || '').trim() === '') {
      categories.push('BRAND_IDENTITY');
    }
    if (missing.includes('GTIN') || missing === 'GTIN') categories.push('GTIN_CORROBORATION');
    if (categories.length === 0) categories.push('UNCLASSIFIED');
    return categories;
  };

  const categoryCounts = {};
  const blockerCounts = {};
  const missingFieldCounts = {};
  const marketplaceCounts = {};
  const partSet = new Set();
  const rows = [];
  for (const item of open) {
    const part = norm(item.part_number);
    partSet.add(part);
    const categories = classify(item);
    for (const c of categories) categoryCounts[c] = (categoryCounts[c] || 0) + 1;
    const blocker = item.blocking_reason || 'UNKNOWN';
    blockerCounts[blocker] = (blockerCounts[blocker] || 0) + 1;
    for (const field of (Array.isArray(item.evidence_missing) ? item.evidence_missing : [])) {
      missingFieldCounts[field] = (missingFieldCounts[field] || 0) + 1;
    }
    const mkt = item.marketplace || 'UNKNOWN';
    marketplaceCounts[mkt] = (marketplaceCounts[mkt] || 0) + 1;
    rows.push({
      key: item.key,
      part_number: part,
      marketplace: mkt,
      listing_id: item.listing_id || null,
      title: item.title || null,
      blocking_reason: blocker,
      reason_codes: item.reason_codes || [],
      evidence_present: item.evidence_present || [],
      evidence_missing: item.evidence_missing || [],
      missing_categories: categories,
      review_count: item.review_count ?? null,
      last_reviewed_at: item.last_reviewed_at || null,
      knowledge_bank_documentary_part_match: kbDocumentaryParts.has(part),
      existing_evidence: {
        canonical_part_number: Boolean(part),
        brand: item.evidence?.brand || null,
        shipping_status: item.evidence?.shipping_status || null,
        title_has_part_number: /[0-9 ]{11,}/.test(String(item.title || ''))
      },
      new_reliable_evidence: null,
      provenance: null,
      evidence_date: null,
      status_after_review: 'NEEDS_EVIDENCE',
      still_missing: [
        ...(item.evidence_missing || []),
        ...(String(item.blocking_reason || '').startsWith('PRODUCT_IDENTITY') ? ['LISTING_BOUND_PRODUCT_IDENTITY'] : []),
        ...(item.blocking_reason === 'SHIPPING_NOT_CONFIRMED' ? ['LISTING_BOUND_MARKET_SHIPPING_PROOF'] : [])
      ].filter((v, i, a) => v && a.indexOf(v) === i),
      next_targeted_step: String(item.blocking_reason || '').startsWith('PRODUCT_IDENTITY')
        ? 'Zoek uitsluitend listinggebonden MPN/model-corroboratie; de kennisbank bevat geen listingkoppeling.'
        : (item.blocking_reason === 'SHIPPING_NOT_CONFIRMED'
          ? 'Zoek uitsluitend listinggebonden verzendbewijs voor het doelland; de kennisbank bevat geen verzendfeiten.'
          : 'Gerichte listingcontrole; geen bewijs Wijzigen zonder betrouwbare bron.')
    });
  }

  return {
    schema_version: 'phase133-knowledge-missing-evidence-matrix-v1',
    generated_at: new Date().toISOString(),
    network_calls: 0,
    gates_relaxed: false,
    summary: {
      open_listing_candidates: open.length,
      unique_open_parts: partSet.size,
      by_blocking_reason: blockerCounts,
      by_missing_category: categoryCounts,
      by_missing_field: missingFieldCounts,
      by_marketplace: marketplaceCounts,
      open_parts_with_documentary_kb_match: [...partSet].filter((p) => kbDocumentaryParts.has(p)).length,
      status_changes_this_phase: 0,
      new_reliable_evidence_records: 0
    },
    knowledge_bank: {
      access: kbAccess.access,
      repository: kbAccess.cloud_repository,
      commit: kbAccess.commit,
      import_version: kbAccess.import_version,
      part_evidence_records: kbAccess.part_evidence?.records ?? null,
      unique_parts: kbAccess.part_evidence?.unique_parts ?? null,
      fact_types: kbAccess.part_evidence?.fact_types ?? null,
      proof_status: kbAccess.part_evidence?.proof_status ?? null,
      gtin_facts: 0,
      supersession_facts: 0,
      service_kit_facts: 0,
      listing_bound_evidence_present: false,
      targeted_reevaluation_phase132: kbAttempt,
      conclusion: 'De cloudkennisbank bevat 4.749 onderdeelrecords (1.109 onderdelen): alleen OEM_PART_NUMBER (4.107) en MODEL_COMPATIBILITY (642), zonder GTIN-, supersession-, servicekit- of listinggebonden bewijs. Herbeoordeling in fase132 leverde 0 nieuwe accepts op; deze matrix classificeert per open kandidaat uitsluitend de ontbrekende stap en voegt geen bewijs toe zonder betrouwbare bron.'
    },
    sample_rows: rows.slice(0, 25),
    rows
  };
}

// ---------------------------------------------------------------------------
// 3. SEO: cohort-blocked audit, title impact and GSC-demand buyable pages
// ---------------------------------------------------------------------------
function truncateAtWord(text, maxLength) {
  const value = String(text || '').replace(/\s+/g, ' ').trim();
  if (value.length <= maxLength) return value;
  const sliced = value.slice(0, maxLength - 1);
  const cut = sliced.includes(' ') ? sliced.replace(/\s+\S*$/, '') : sliced;
  return `${cut.replace(/[.,;:\-—]+$/, '').trimEnd()}…`;
}
function buildPartSeoTitle(formattedPartNo, displayPartName, budget) {
  const suffix = ' | STIHLDecoder';
  const prefix = `STIHL ${formattedPartNo} `;
  const tail = ' — Geschikte Modellen';
  return `${prefix}${truncateAtWord(displayPartName, budget)}${tail}${suffix}`;
}

function buildSeoArtifacts() {
  const audit = readJson('output/phase132/seo_audit.json');
  const blockedParts = audit.content_gates_pass_but_cohort_blocked?.parts || [];
  const blockedSet = new Set(blockedParts);
  const blockedRows = (audit.rows || []).filter((row) => blockedSet.has(row.part_number));
  const cohortAudit = {
    schema_version: 'phase133-cohort-blocked-audit-v1',
    generated_at: new Date().toISOString(),
    ceiling: {
      constant: 'MAX_WAVE7_COHORT_SIZE',
      value: MAX_WAVE7_COHORT_SIZE,
      changed: false,
      wave7_selected_count: readJson('data/seo/part_indexation_wave7.json').parts.length,
      owner_authorization_for_increase: false
    },
    summary: {
      content_gates_pass_but_cohort_blocked: blockedRows.length,
      documented_in_phase132: blockedParts.length,
      by_source_phase: blockedRows.reduce((acc, row) => {
        acc[row.source_phase] = (acc[row.source_phase] || 0) + 1;
        return acc;
      }, {}),
      all_not_indexable_registry: blockedRows.every((row) => row.in_indexable_registry === false),
      all_not_in_nl_sitemap: blockedRows.every((row) => row.in_nl_sitemap === false),
      all_failed_only_cohort_gate: blockedRows.every((row) => (row.failed_gates || []).length === 1 && row.failed_gates[0] === 'COHORT_CAPACITY_AVAILABLE')
    },
    pages: blockedRows.map((row) => ({
      part_number: row.part_number,
      clean_name: row.clean_name,
      catalog_name: row.catalog_name,
      published_model_count: row.published_model_count,
      total_model_count: row.total_model_count,
      name_quality: row.name_quality,
      source_phase: row.source_phase,
      failed_gates: row.failed_gates,
      in_indexable_registry: row.in_indexable_registry,
      in_nl_sitemap: row.in_nl_sitemap,
      in_de_sitemap: row.in_de_sitemap
    })),
    conclusion: 'Alle 76 pagina\'s halen de inhoudelijke gates en zijn alleen geblokkeerd door het bestaande Wave 7-cohortplafond (3.000/3.000). Het plafond is niet verhoogd; uitbreiding vereist expliciete eigenaarsautorisatie.'
  };

  // Title/description impact on the existing 3,843 indexable pages.
  const buyable = new Set((readJson('output/phase132/buyable_before.json').buyable_part_numbers || []).map(norm));
  const indexable = getAllIndexablePartsList();
  const oldBudget = Math.max(1, 65 - 15 - 21 - 20); // 9 characters
  const newBudget = Math.max(1, 80 - 15 - 21 - 20); // 24 characters (total title <= 80)
  let oldTruncated = 0;
  let newTruncated = 0;
  let indexableBuyable = 0;
  const examples = [];
  for (const entry of indexable) {
    const name = entry.clean_name || entry.part_name || entry.name || '';
    const formatted = entry.part_number_display || PartNormalizer.formatPartNumber(entry.part_number);
    const oldName = truncateAtWord(name, oldBudget);
    const newName = truncateAtWord(name, newBudget);
    if (oldName !== name) oldTruncated += 1;
    if (newName !== name) newTruncated += 1;
    const isBuyable = buyable.has(norm(entry.part_number));
    if (isBuyable) indexableBuyable += 1;
    if ((examples.length < 10 || entry.part_number === '00006421239') && oldName !== name) {
      examples.push({
        part_number: entry.part_number,
        clean_name: name,
        buyable: isBuyable,
        old_title: buildPartSeoTitle(formatted, name, oldBudget),
        new_title: buildPartSeoTitle(formatted, name, newBudget),
        meta_description_new_buyable: isBuyable
          ? truncateAtWord(`Bekijk op welke STIHL machines onderdeel ${formatted} (${name.toLowerCase()}) voorkomt (${entry.model_count || entry.published_model_count || 0} modellen). Directe koopmogelijkheden en compatibiliteit.`, 155)
          : null
      });
    }
  }
  const titleImpact = {
    schema_version: 'phase133-seo-title-impact-v1',
    generated_at: new Date().toISOString(),
    indexable_parts_total: indexable.length,
    indexable_and_buyable_parts: indexableBuyable,
    old_name_budget_chars: oldBudget,
    new_name_budget_chars: newBudget,
    indexable_titles_with_truncated_name_before: oldTruncated,
    indexable_titles_with_truncated_name_after: newTruncated,
    reduced_truncated_titles: oldTruncated - newTruncated,
    meta_description_change: 'Indexeerbare pagina\'s met een directe geverifieerde aanbieding noemen nu directe koopmogelijkheden in de meta description, zonder prijs-, voorraad- of verkoopclaims.',
    examples
  };

  // Top GSC-demand models -> existing indexed & buyable part pages.
  const gsc = readJson('output/phase119/gsc_priority.json');
  const database = JSON.parse(fs.readFileSync(path.join(projectRoot, 'data', 'stihl_database.json'), 'utf8'));
  const indexableSet = new Set(indexable.map((e) => norm(e.part_number)));
  const entryByPart = new Map(indexable.map((e) => [norm(e.part_number), e]));
  const modelFamilies = [...(gsc.models_coverage || [])].sort((a, b) => (b.impressions || 0) - (a.impressions || 0));
  const demandByPart = new Map();
  for (const family of modelFamilies.slice(0, 15)) {
    const famKey = String(family.model_family || '').toUpperCase().replace(/\s+/g, ' ').trim();
    const matchingModels = (database.models || []).filter((model) => {
      const name = String(model.model_name || '').toUpperCase().replace(/\s+/g, ' ').trim();
      return name === famKey || name.startsWith(`${famKey} `) || name.startsWith(`${famKey}/`);
    });
    for (const model of matchingModels) {
      let parts = [];
      try { parts = PartCatalogResolver.getPartsForModel(model, null, null, database); } catch { parts = []; }
      for (const part of parts) {
        const pn = norm(part.part_number);
        if (!pn || !indexableSet.has(pn) || !buyable.has(pn)) continue;
        const current = demandByPart.get(pn) || { part_number: pn, families: new Set(), impressions: 0 };
        current.families.add(family.model_family);
        current.impressions += Number(family.impressions) || 0;
        demandByPart.set(pn, current);
      }
    }
  }
  const topPages = [...demandByPart.values()]
    .sort((a, b) => b.impressions - a.impressions || b.families.size - a.families.size || a.part_number.localeCompare(b.part_number))
    .slice(0, 30)
    .map((row, index) => {
      const entry = entryByPart.get(row.part_number) || {};
      const name = entry.clean_name || '';
      const formatted = entry.part_number_display || PartNormalizer.formatPartNumber(row.part_number);
      return {
        rank: index + 1,
        part_number: row.part_number,
        clean_name: name,
        model_families: [...row.families],
        gsc_family_impressions: row.impressions,
        in_indexable_registry: true,
        in_buyable_snapshot: true,
        url: `https://www.stihldecoder.nl/onderdeelnummer/${row.part_number}/`,
        old_title: buildPartSeoTitle(formatted, name, oldBudget),
        new_title: buildPartSeoTitle(formatted, name, newBudget)
      };
    });
  const gscPages = {
    schema_version: 'phase133-seo-gsc-buyable-pages-v1',
    generated_at: new Date().toISOString(),
    method: 'GSC export 2026-11-02..2026-11-29 (query/model-family impressions) via output/phase119/gsc_priority.json models_coverage; gekoppeld aan bestaande canonieke fitments, indexeerbare registry (3.843) en productie-buyable snapshot (8.022). Alleen bestaande pagina\'s; geen nieuwe indexatie.',
    gsc_period: gsc.gsc ? { start: gsc.gsc.measurement_start, end: gsc.gsc.measurement_end, source_file: gsc.gsc.source_file } : null,
    top_families_considered: modelFamilies.slice(0, 15).map((f) => ({ model_family: f.model_family, impressions: f.impressions, clicks: f.clicks })),
    pages: topPages
  };

  return { cohortAudit, titleImpact, gscPages };
}

// ---------------------------------------------------------------------------
// 4. Amazon worker analysis (from recorded production admin status)
// ---------------------------------------------------------------------------
function buildAmazonAnalysis() {
  const admin = readJson('output/phase133/amazon_admin_snapshot.json');
  const status = admin.data || admin;
  const growth = status.growth || {};
  const statuses = status.statuses || {};
  const sources = Array.isArray(growth.sources) ? growth.sources : [];
  return {
    schema_version: 'phase133-amazon-worker-analysis-v1',
    generated_at: new Date().toISOString(),
    snapshot: {
      measured_at: status.generated_at || null,
      scheduler_active: status.paused === false && status.killed === false && growth.automatic_cycles > 0,
      last_successful_cycle: status.last_successful_cycle || null,
      last_cycle_at: status.last_cycle_at || null,
      last_cycle_reason: status.last_cycle_reason || null,
      last_batch_size: status.last_batch_size ?? null,
      totals: status.totals || {},
      daily: {
        limit: status.daily_limit ?? null,
        processed_today: status.processed_today ?? null,
        daily_date: status.daily_date || null
      },
      statuses,
      ready_for_activation: status.ready_for_activation ?? statuses.READY_FOR_ACTIVATION ?? 0,
      needs_evidence: statuses.NEEDS_EVIDENCE ?? 0,
      awaiting_new_evidence: status.awaiting_new_evidence ?? 0,
      tries_without_new_evidence: status.tries_without_new_evidence ?? 0,
      active_total: statuses.ACTIVE ?? 0,
      already_active: statuses.ALREADY_ACTIVE ?? 0,
      rejected: statuses.REJECTED ?? 0,
      queue_total: status.queue_total ?? null,
      top_blocked_reasons: status.top_blocked_reasons || [],
      source_statuses: sources,
      active_sources: status.active_sources || [],
      source_errors: status.source_errors || [],
      production_activation_allowed: status.production_activation_allowed === true,
      new_active_today: status.new_active_today ?? 0,
      new_active_7d: status.new_active_7d ?? 0,
      new_unique_parts_with_buy_link: status.new_unique_parts_with_buy_link ?? 0,
      growth: {
        new_asins_discovered_today: growth.growth?.new_asins_discovered_today ?? null,
        new_asins_discovered_total: growth.growth?.new_asins_discovered_total ?? null,
        new_candidates_today: growth.growth?.new_candidates_today ?? null,
        new_technical_matches_today: growth.growth?.new_technical_matches_today ?? null
      }
    },
    separated_measurements: {
      worker_runs: status.totals?.cycles > 0 && status.last_cycle_at !== status.last_successful_cycle ? true : Boolean(status.last_cycle_at),
      worker_evaluates_candidates: (status.totals?.processed || 0) > 0,
      worker_discovers_new_asins_from_sources: growth.growth?.new_asins_discovered_today ?? 0,
      worker_fills_evidence: status.totals?.needs_evidence || 0,
      worker_activates_offers: status.new_active_today > 0,
      note: `De scheduler draait (${status.totals?.cycles ?? 0} cycli) en verwerkt kandidaten, maar autonome activatie is uitgeschakeld (AMAZON_CONTINUOUS_ACTIVATION_ENABLED niet true) en de enige beschikbare bron is het bestaande EVIDENCE_ARCHIVE. Er zijn vandaag ${status.new_active_today ?? 0} nieuwe ACTIVE-aanbiedingen en ${statuses.READY_FOR_ACTIVATION ?? 0} READY_FOR_ACTIVATION.`
    },
    why_no_activation: {
      primary: 'PRODUCTION_ACTIVATION_DISALLOWED',
      detail: 'production_activation_allowed=false; AMAZON_CONTINUOUS_ACTIVATION_ENABLED ontbreekt in de productieomgeving. READY_FOR_ACTIVATION staat op 0; de 200 verwerkte kandidaten van vandaag eindigden in NEEDS_EVIDENCE (o.a. BRAND_NOT_VERIFIABLE, MISSING_BRAND, TITLE_MISSING_PART_NUMBER_BODY_MENTIONS_PART, NL_DESTINATION_NOT_EVIDENCED, AMBIGUOUS_MULTIPLE_PART_NUMBERS).',
      missing_authorization: ['AMAZON_CONTINUOUS_ACTIVATION_ENABLED=true (eigenaar/Render-env)', 'aanvullende geautoriseerde bron voor nieuwe ASIN-evidence (Creators API/SiteStripe/leveranciersfeed)'],
      activatable_candidates_now: statuses.READY_FOR_ACTIVATION ?? 0
    },
    required_permissions_to_activate: [
      'AMAZON_CONTINUOUS_ACTIVATION_ENABLED=true in de bestaande Render-omgeving (eigenaarstoestemming; niet lokaal/Repo te zetten).',
      'Bestaande AMAZON_DIRECT_ASIN_ENABLED != false en kill-switch uit; Two-Gate en evidence-regels blijven ongewijzigd.'
    ],
    worker_optimizations_phase133: [
      'Prioriteitsscores worden eenmaal per kandidaat berekend in plaats van bij iedere sorteercomparison (voorkomt O(n log n) herbouw van GSC-set/modellen).',
      'READY_FOR_ACTIVATION-kandidaten met reden ACTIVATION_DISABLED_BY_POLICY worden geparkeerd (awaiting_new_evidence) zolang activatie uit staat en verbruiken geen daglimiet meer; zodra productieactivering aan staat, worden ze direct weer selecteerbaar.',
      'Bestaande awaiting_new_evidence/fingerprint-skip en daglimiet 200 blijven ongewijzigd; geen limietverhoging.'
    ]
  };
}

// ---------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------
const ebayPlan = buildEbayResumePlan();
const ebayStates = readJson('output/phase132/phase132_batch_selection.json').selected.map((row, index) => {
  const part = norm(row.part_number);
  const cpPath = path.join(projectRoot, 'output/phase132/checkpoints', `${part}.json`);
  let cp = null;
  try { cp = JSON.parse(fs.readFileSync(cpPath, 'utf8')); } catch { cp = null; }
  return {
    order: index + 1,
    part_number: part,
    part_name: row.part_name_normalized || row.part_name || null,
    priority_band: row.priority_band || null,
    resumed_from_phase: row.resumed_from_phase || '132',
    gsc_rank: row.gsc_rank ?? null,
    gsc_impressions: row.gsc_impressions ?? null,
    checkpoint_complete: cp?.complete === true,
    checkpoint_status: cp?.status || null,
    decision: cp?.decision || null
  };
});
writeJson('ebay_checkpoint_states.json', {
  schema_version: 'phase133-ebay-checkpoint-states-v1',
  generated_at: new Date().toISOString(),
  total: ebayStates.length,
  complete: ebayStates.filter((s) => s.checkpoint_complete).length,
  open: ebayStates.filter((s) => !s.checkpoint_complete).length,
  rows: ebayStates
});
writeJson('ebay_resume_plan.json', ebayPlan);
writeJson('knowledge_missing_evidence_matrix.json', buildKnowledgeMatrix());
const { cohortAudit, titleImpact, gscPages } = buildSeoArtifacts();
writeJson('seo_cohort_blocked_audit.json', cohortAudit);
writeJson('seo_title_impact.json', titleImpact);
writeJson('seo_top_gsc_buyable_pages.json', gscPages);
writeJson('amazon_worker_analysis.json', buildAmazonAnalysis());
writeJson('supplier_connection_plan.json', {
  schema_version: 'phase133-supplier-connection-plan-v1',
  generated_at: new Date().toISOString(),
  status_values: Object.values(SUPPLIER_PROGRAM_STATUS).filter((v) => v !== 'CANDIDATE_REQUIRES_OWNER_CONSENT'),
  network_calls: 0,
  contracts_or_tracking_links_created: false,
  programs: buildSupplierConnectionPlan()
});
console.log('phase133 audits complete');
