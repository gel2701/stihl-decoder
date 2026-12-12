#!/usr/bin/env node
/**
 * scripts/de16_renewal_schedule.mjs
 *
 * Phase DE-16 — the rolling renewal schedule of the German Amazon.de proof.
 *
 * Reads the registry, the audit and the measurement ledger, and writes:
 *
 *   - `data/affiliate/de16_renewal_plan.json`: which proof is renewed on which
 *     day, and how the expiry dates spread after that,
 *   - with `--due`: `data/affiliate/de14_evidence_queue.json`, filled with the
 *     work of today, so the existing batch runner
 *     (`scripts/de14_evidence_batch.cjs`) measures exactly that list.
 *
 * Nothing is measured and no proof is written here.
 *
 * Usage:
 *   node scripts/de16_renewal_schedule.mjs
 *   node scripts/de16_renewal_schedule.mjs --due
 *   node scripts/de16_renewal_schedule.mjs --capacity=88 --margin=2 --json
 *   node scripts/de16_renewal_schedule.mjs --now=2027-01-04T00:00:00Z --due
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildEvidenceAudit } from '../src/affiliate/AmazonEvidenceContinuity.js';
import {
  buildRollingRenewalPlan,
  renewalEntriesDueOn,
  splitByCooldown
} from '../src/affiliate/AmazonRollingRenewal.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const REGISTRY = 'data/affiliate/verified_amazon_registry.json';
const EBAY = 'data/affiliate/ebay_offers.json';
const LEDGER = 'data/affiliate/de14_evidence_raw.json';
const PLAN_OUT = 'data/affiliate/de16_renewal_plan.json';
const QUEUE_OUT = 'data/affiliate/de14_evidence_queue.json';

function readJson(relativePath) {
  const file = path.join(rootDir, relativePath);
  if (!fs.existsSync(file)) return null;
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function argValue(flag) {
  const prefix = `${flag}=`;
  const inline = process.argv.find(raw => raw.startsWith(prefix));
  if (inline) return inline.slice(prefix.length);
  const index = process.argv.indexOf(flag);
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : null;
}

function writeJson(relativePath, doc) {
  fs.mkdirSync(path.dirname(path.join(rootDir, relativePath)), { recursive: true });
  fs.writeFileSync(path.join(rootDir, relativePath), `${JSON.stringify(doc, null, 2)}\n`);
}

function main() {
  const nowArg = argValue('--now');
  const now = nowArg ? Date.parse(nowArg) : Date.now();
  const registry = readJson(REGISTRY);
  const ebay = readJson(EBAY) || { offers: [] };
  const ledger = readJson(LEDGER);

  const audit = buildEvidenceAudit(registry.offers || [], { now, ebayOffers: ebay.offers || [] });
  const plan = buildRollingRenewalPlan(audit, {
    now,
    capacityPerDay: Number(argValue('--capacity') || 0) || undefined,
    marginDays: argValue('--margin') === null ? undefined : Number(argValue('--margin'))
  });
  const due = renewalEntriesDueOn(plan, plan.today);
  const { ready, blocked } = splitByCooldown(due, ledger, { now });

  const report = {
    ...plan,
    // The committed plan is the schedule, not the full record set: the ASIN list
    // per day is enough to read or audit it, and `queue:de16` rebuilds the
    // entries from the registry at run time.
    schedule: plan.schedule.map(day => ({
      date: day.date,
      count: day.count,
      only_german_option: day.only_german_option,
      at_risk: day.at_risk,
      renewed_until: day.renewed_until,
      asins: day.asins
    })),
    registry: REGISTRY,
    ledger: LEDGER,
    evidence: {
      active_german_amazon_records: audit.active_german_amazon_records,
      states: audit.states,
      first_expiry: audit.first_expiry,
      runway_days: audit.runway_days
    },
    due_today: {
      scheduled: due.length,
      ready: ready.length,
      blocked_by_cooldown: blocked.length,
      asins: ready.map(entry => entry.asin)
    },
    verify_command: `node scripts/amazon_de_refresh.mjs --apply --window-days=30 --evidence ${LEDGER} --phase DE-16 --parts=${ready.length}`
  };
  writeJson(PLAN_OUT, report);

  if (process.argv.includes('--due')) {
    const queue = {
      phase: 'DE-16',
      generated_at: new Date(now).toISOString(),
      registry: REGISTRY,
      ledger: LEDGER,
      schedule: PLAN_OUT,
      audit: {
        active_german_amazon_records: audit.active_german_amazon_records,
        states: audit.states,
        first_expiry: audit.first_expiry,
        runway_days: audit.runway_days
      },
      capacity: plan.capacity,
      progress: {
        due_today: due.length,
        ready: ready.length,
        blocked_by_cooldown: blocked.length,
        planned_days: plan.schedule.length
      },
      // The runner reads `batch.entries`: this is exactly the work of today.
      batch: {
        size: ready.length,
        limit: ready.length,
        entries: ready.map(entry => ({
          asin: entry.asin,
          part_number: entry.part_number,
          priority: entry.only_german_option ? 'SINGLE_GERMAN_OPTION_RENEWAL' : 'ROLLING_RENEWAL',
          renewal_date: entry.renewal_date,
          expires_at: entry.expires_at
        }))
      },
      blocked_by_cooldown: blocked,
      entries: due,
      verify_command: report.verify_command,
      rules: plan.rules,
      fail_closed: true
    };
    writeJson(QUEUE_OUT, queue);
  }

  if (process.argv.includes('--json')) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  const { capacity, proofs, before, after } = plan;
  console.log(`Proofs to renew: ${proofs.to_renew} (${proofs.only_german_option} as the only German buy option, ${proofs.already_expired} already expired)`);
  console.log(`Capacity: ${capacity.per_day}/day · ${capacity.days_of_work} days · ${capacity.runs_per_day_estimate} run(s) per day`);
  console.log(`Schedule: ${capacity.first_renewal_date} → ${capacity.last_renewal_date} (margin ${capacity.margin_days} days before ${capacity.planned_until})`);
  console.log(`Capacity sufficient: ${capacity.capacity_sufficient} · unscheduled: ${proofs.unscheduled}`);
  console.log(`Peak before: ${before.peak.proofs} proofs on ${before.peak.date}`);
  console.log(`Peak after:  ${after.peak.proofs} proofs on ${after.peak.date}`);
  console.log(`Due today (${plan.today}): ${due.length} · ready ${ready.length} · cooldown ${blocked.length}`);
  for (const day of plan.schedule.slice(0, 4)) {
    console.log(`  ${day.date}: ${day.count} proofs (${day.only_german_option} only option) → valid until ${day.renewed_until}`);
  }
  if (plan.schedule.length > 4) console.log(`  … last ${capacity.last_renewal_date}: ${plan.schedule[plan.schedule.length - 1].count} proofs`);
  console.log(`Steady state after the spread: ${capacity.steady_state_per_day}/day`);
  console.log(`Written: ${PLAN_OUT}${process.argv.includes('--due') ? ` + ${QUEUE_OUT}` : ''}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main();
}
