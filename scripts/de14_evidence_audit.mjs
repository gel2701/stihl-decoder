#!/usr/bin/env node
/**
 * scripts/de14_evidence_audit.mjs
 *
 * Phase DE-14 — audit of the German Amazon.de proof, with the daily capacity the
 * renewal needs and the record-level explanation of the remaining DE-13 coverage
 * groups (281 / 106 / 12).
 *
 * Reads only committed data and writes nothing to the registry.
 *
 * Output: data/affiliate/de14_evidence_audit.json
 *
 * Usage:
 *   node scripts/de14_evidence_audit.mjs
 *   node scripts/de14_evidence_audit.mjs --per-run=40 --runs-per-day=2 --json
 *   node scripts/de14_evidence_audit.mjs --now=2027-01-05T00:00:00Z
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildEvidenceAudit, planDailyCapacity } from '../src/affiliate/AmazonEvidenceContinuity.js';
import { buildModelPartIndex, normalizePartNumber, selectDe11Offers } from './de12_coverage_analysis.mjs';
import { DE_PILOT_MODELS, DE13_MODEL_SLUGS } from '../src/i18n/dePublication.js';
import { DE13_THRESHOLDS } from './de13_coverage_completion.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const REGISTRY = 'data/affiliate/verified_amazon_registry.json';
const EBAY = 'data/affiliate/ebay_offers.json';
const DATABASE = 'data/stihl_database.json';
const OUT = 'data/affiliate/de14_evidence_audit.json';

function readJson(relativePath) {
  return JSON.parse(fs.readFileSync(path.join(rootDir, relativePath), 'utf8'));
}

function argValue(flag) {
  const prefix = `${flag}=`;
  const inline = process.argv.find(raw => raw.startsWith(prefix));
  if (inline) return inline.slice(prefix.length);
  const index = process.argv.indexOf(flag);
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : null;
}

/**
 * Record-level split of the DE-11 parts that are still outside the German
 * catalog. A part is counted once: a part that sits on both a below-threshold
 * model and an EVIDENCE_STORE_LINKED model appears in both flags, but only once
 * in the total.
 *
 * @param {Object} database
 * @param {Array<Object>} amazonOffers
 * @returns {Object}
 */
export function buildOutsideCatalogReconciliation(database, amazonOffers) {
  const { byPart, models } = buildModelPartIndex(database);
  const publishedSlugs = new Set(DE_PILOT_MODELS.map(entry => entry.slug));
  const batchSlugs = new Set(DE13_MODEL_SLUGS);
  const { offers } = selectDe11Offers(amazonOffers);
  const de11Parts = [...new Set(offers.map(offer => normalizePartNumber(offer.part_number)).filter(Boolean))];

  const visible = new Set();
  for (const model of models) {
    if (!publishedSlugs.has(model.slug) && !batchSlugs.has(model.slug)) continue;
    for (const part of model.part_numbers) visible.add(part);
  }

  const rows = de11Parts
    .filter(part => !visible.has(part))
    .map((part) => {
      const owners = (byPart.get(part) || []).map(model => ({
        slug: model.slug,
        documented_parts: model.parts,
        data_status: model.data_status || null,
        reason: model.data_status === 'EVIDENCE_STORE_LINKED' ? 'EVIDENCE_STORE_LINKED' : 'BELOW_DE13_THRESHOLD'
      }));
      const esl = owners.some(owner => owner.reason === 'EVIDENCE_STORE_LINKED');
      const below = owners.some(owner => owner.reason === 'BELOW_DE13_THRESHOLD');
      return {
        part_number: part,
        models: owners.map(owner => owner.slug),
        no_documented_model: owners.length === 0,
        on_evidence_store_linked_model: esl,
        on_below_threshold_model: below,
        unique_group: owners.length === 0
          ? 'NO_MODEL'
          : (esl && below ? 'BOTH' : (esl ? 'EVIDENCE_STORE_LINKED_MODEL' : 'BELOW_THRESHOLD_MODEL'))
      };
    });

  const count = predicate => rows.filter(predicate).length;
  const noModel = count(row => row.no_documented_model);
  const withModel = rows.length - noModel;
  const eslOnly = count(row => row.unique_group === 'EVIDENCE_STORE_LINKED_MODEL');
  const belowOnly = count(row => row.unique_group === 'BELOW_THRESHOLD_MODEL');
  const both = count(row => row.unique_group === 'BOTH');
  const eslModels = new Set(rows.flatMap(row => row.models).filter(slug => {
    const model = models.find(candidate => candidate.slug === slug);
    return model && model.data_status === 'EVIDENCE_STORE_LINKED';
  }));
  const belowModels = new Set(rows.flatMap(row => row.models).filter(slug => {
    const model = models.find(candidate => candidate.slug === slug);
    return model && model.data_status !== 'EVIDENCE_STORE_LINKED';
  }));

  return {
    de11_parts: de11Parts.length,
    still_outside_catalog: rows.length,
    groups: {
      no_documented_model: noModel,
      on_a_model_outside_the_catalog: withModel,
      of_which_only_evidence_store_linked_model: eslOnly,
      of_which_only_below_threshold_model: belowOnly,
      of_which_on_both_model_kinds: both
    },
    unique_parts: noModel + withModel,
    counts_once_only: noModel + eslOnly + belowOnly + both === rows.length,
    models: {
      total: eslModels.size + belowModels.size,
      evidence_store_linked: eslModels.size,
      below_threshold: belowModels.size,
      threshold: DE13_THRESHOLDS
    },
    rows
  };
}

function main() {
  const nowArg = argValue('--now');
  const now = nowArg ? Date.parse(nowArg) : Date.now();
  const registry = readJson(REGISTRY);
  const ebay = readJson(EBAY);
  const database = readJson(DATABASE);

  const audit = buildEvidenceAudit(registry.offers || [], { now, ebayOffers: ebay.offers || [] });
  const capacity = planDailyCapacity(audit, {
    measuredPerRun: Number(argValue('--per-run') || 40),
    runsPerDay: Number(argValue('--runs-per-day') || 1)
  });
  const outsideCatalog = buildOutsideCatalogReconciliation(database, registry.offers || []);

  const report = {
    phase: 'DE-14',
    generated_at: new Date(now).toISOString(),
    source: { registry: REGISTRY, ebay: EBAY, database: DATABASE },
    evidence: audit,
    capacity,
    de13_coverage: outsideCatalog,
    fail_closed: true
  };

  fs.mkdirSync(path.dirname(path.join(rootDir, OUT)), { recursive: true });
  fs.writeFileSync(path.join(rootDir, OUT), `${JSON.stringify(report, null, 2)}\n`);

  if (process.argv.includes('--json')) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  const { states, buckets, risk, needs_evidence } = audit;
  console.log(`Amazon.de ACTIVE records: ${audit.active_german_amazon_records}`);
  console.log(`  usable: ${states.usable} · within 7d: ${buckets.within_7_days} · 14d: ${buckets.within_14_days} · 21d: ${buckets.within_21_days}`);
  console.log(`  expired: ${states.expired} · without any German proof: ${needs_evidence.records}`);
  console.log(`  first expiry ${audit.first_expiry} (${audit.runway_days} days)`);
  console.log(`  only German buy option at risk within 21 days: ${risk.parts_that_lose_the_only_option_within_21_days} parts (${risk.records} records)`);
  console.log(`Capacity: ${capacity.required_per_day}/day strict, ${capacity.recommended_per_day}/day recommended, max ${capacity.max_per_run} per run`);
  console.log(`DE-13 coverage: ${outsideCatalog.still_outside_catalog} parts = ${outsideCatalog.groups.no_documented_model} without model + ${outsideCatalog.groups.on_a_model_outside_the_catalog} on a model `
    + `(${outsideCatalog.groups.of_which_only_below_threshold_model} only below threshold, ${outsideCatalog.groups.of_which_only_evidence_store_linked_model} only ESL, ${outsideCatalog.groups.of_which_on_both_model_kinds} both)`);
  console.log(`Written: ${OUT}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main();
}
