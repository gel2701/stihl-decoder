#!/usr/bin/env node
/**
 * scripts/de17_evidence_monitor.mjs
 *
 * Phase DE-17 — daily watch on the German Amazon.de proof.
 *
 * Runs the existing DE-16 planner read-only and reports:
 *
 *   - how many ASINs must be checked today (and how many the cooldown blocks),
 *   - the daily capacity and whether it still covers the schedule,
 *   - the expiry groups per day, with the day each proof is scheduled to be
 *     renewed and the margin that is left,
 *   - the parts whose only German buy option it is,
 *   - the 155 candidates without any German proof and when their cooldown ends.
 *
 * With `--github-issue` it keeps ONE issue up to date (found by a hidden marker
 * in the body, never a second copy) and it adds a comment only when the alert
 * state changes, so a daily run does not send a daily notification.
 *
 * It never opens an Amazon page, never writes a proof and never moves a date. A
 * renewal still needs a live measurement in the authorized browser.
 *
 * Usage:
 *   node scripts/de17_evidence_monitor.mjs
 *   node scripts/de17_evidence_monitor.mjs --json
 *   node scripts/de17_evidence_monitor.mjs --github-issue     # needs GH_TOKEN
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildEvidenceAudit } from '../src/affiliate/AmazonEvidenceContinuity.js';
import {
  buildRollingRenewalPlan,
  renewalEntriesDueOn,
  splitByCooldown,
  DE16_DEFAULT_CAPACITY_PER_DAY
} from '../src/affiliate/AmazonRollingRenewal.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const REGISTRY = 'data/affiliate/verified_amazon_registry.json';
const EBAY = 'data/affiliate/ebay_offers.json';
const LEDGER = 'data/affiliate/de14_evidence_raw.json';
/** The marker that makes the issue findable without a second copy. */
export const DE17_ISSUE_MARKER = '<!-- de17-evidence-monitor -->';
export const DE17_ISSUE_TITLE = 'DE-bewijsverplichting — dagelijkse bewaking Amazon.de';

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

const dayDiff = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);

/**
 * The full monitor report. Pure: it takes the three stores and the clock, so the
 * workflow, a test and a manual run all see the same numbers.
 *
 * @param {{ registry: Object, ebay?: Object, ledger?: Object, now?: number, capacityPerDay?: number }} input
 * @returns {Object}
 */
export function buildMonitorReport(input) {
  const now = Number.isFinite(input.now) ? input.now : Date.now();
  const registry = input.registry || { offers: [] };
  const capacityPerDay = Number(input.capacityPerDay) > 0
    ? Math.floor(Number(input.capacityPerDay))
    : DE16_DEFAULT_CAPACITY_PER_DAY;

  const audit = buildEvidenceAudit(registry.offers || [], { now, ebayOffers: (input.ebay || {}).offers || [] });
  const plan = buildRollingRenewalPlan(audit, { now, capacityPerDay });
  const due = renewalEntriesDueOn(plan, plan.today);
  const { ready, blocked } = splitByCooldown(due, input.ledger, { now });

  // Where the planner puts each proof, so every expiry group can be checked
  // against its own deadline.
  const renewalDay = new Map();
  for (const day of plan.schedule) {
    for (const entry of day.entries || (day.asins || []).map(asin => ({ asin }))) {
      renewalDay.set(entry.asin, day.date);
    }
  }

  const groups = new Map();
  for (const record of audit.records) {
    if (record.status !== 'USABLE' && record.status !== 'EXPIRED') continue;
    const expiry = record.expires_at ? record.expires_at.slice(0, 10) : plan.today;
    if (!groups.has(expiry)) {
      groups.set(expiry, { expiry, proofs: 0, only_german_option: 0, scheduled_days: new Set(), asins: [] });
    }
    const group = groups.get(expiry);
    group.proofs += 1;
    if (record.german_options === 1) group.only_german_option += 1;
    group.asins.push(record.asin);
    const day = renewalDay.get(record.asin);
    if (day) group.scheduled_days.add(day);
  }

  const expiryGroups = [...groups.values()]
    .sort((a, b) => a.expiry.localeCompare(b.expiry))
    .map((group) => {
      const days = [...group.scheduled_days].sort();
      const first = days[0] || null;
      const last = days[days.length - 1] || null;
      return {
        expiry: group.expiry,
        proofs: group.proofs,
        only_german_option: group.only_german_option,
        first_renewal_day: first,
        last_renewal_day: last,
        // Days between the last scheduled renewal and the expiry: 0 means the
        // plan renews on the expiry day itself, which leaves no room.
        margin_days: last ? dayDiff(last, group.expiry) : null,
        // On time means the renewal is planned on or before the expiry day. A
        // margin of zero is on time but tight: no room for a missed run.
        on_time: Boolean(last) && dayDiff(last, group.expiry) >= 0,
        tight: Boolean(last) && dayDiff(last, group.expiry) === 0,
        asins: group.asins
      };
    });

  const missingEntries = audit.records
    .filter(record => record.status === 'MISSING')
    .map(record => ({ asin: record.asin, part_number: record.part_number }));
  const missingCooldown = splitByCooldown(missingEntries, input.ledger, { now });
  const retryAfter = missingCooldown.blocked
    .map(entry => entry.retry_after)
    .filter(Boolean)
    .sort()[0] || null;

  const capacitySufficient = plan.capacity.capacity_sufficient;
  const alert = ready.length > 0;
  // The alert key only flips when the situation really changes, so a quiet day
  // does not comment on the issue again.
  const alertKey = `${capacitySufficient ? 'CAPACITY_OK' : 'CAPACITY_SHORT'}|${alert ? 'DUE' : 'IDLE'}`;
  const stateKey = `${plan.today}|due=${due.length}|ready=${ready.length}|missing=${missingEntries.length}|${alertKey}`;

  return {
    phase: 'DE-17',
    generated_at: new Date(now).toISOString(),
    today: plan.today,
    evidence: {
      active_german_amazon_records: audit.active_german_amazon_records,
      usable: audit.states.usable,
      expired: audit.states.expired,
      missing: audit.states.missing,
      first_expiry: audit.first_expiry,
      runway_days: audit.runway_days
    },
    capacity: {
      per_day: plan.capacity.per_day,
      days_of_work: plan.capacity.days_of_work,
      first_renewal_date: plan.capacity.first_renewal_date,
      last_renewal_date: plan.capacity.last_renewal_date,
      planned_until: plan.capacity.planned_until,
      margin_days: plan.capacity.margin_days,
      steady_state_per_day: plan.capacity.steady_state_per_day,
      capacity_sufficient: capacitySufficient,
      unscheduled: plan.proofs.unscheduled,
      proofs_to_renew: plan.proofs.to_renew
    },
    due_today: {
      scheduled: due.length,
      ready: ready.length,
      blocked_by_cooldown: blocked.length,
      asins: ready.map(entry => entry.asin)
    },
    expiry_groups: expiryGroups,
    early_expiry_on_time: expiryGroups.every(group => group.on_time),
    risk: {
      parts_with_a_single_german_option: audit.risk.parts_with_a_single_german_option,
      parts_that_lose_the_only_option_within_21_days: audit.risk.parts_that_lose_the_only_option_within_21_days,
      part_numbers: audit.risk.part_numbers
    },
    missing_workstock: {
      records: missingEntries.length,
      part_numbers: audit.needs_evidence.part_numbers,
      blocked_by_cooldown: missingCooldown.blocked.length,
      ready: missingCooldown.ready.length,
      retry_after: retryAfter
    },
    peak: { before: plan.before.peak, after: plan.after.peak },
    alert,
    alert_key: alertKey,
    state_key: stateKey,
    actions: {
      needs_browser_run: alert,
      command: 'npm run queue:de16 && <browser batch> && node scripts/amazon_de_refresh.mjs --apply --window-days=30 --evidence data/affiliate/de14_evidence_raw.json --phase DE-16',
      runbook: 'docs/DE_EVIDENCE_REFRESH_OPERATIONS.md'
    }
  };
}

/** The issue body. Markdown only, no secret and no raw inventory. */
export function renderIssueBody(report) {
  const lines = [];
  lines.push(DE17_ISSUE_MARKER);
  lines.push(`<!-- de17-monitor:state=${report.state_key} alert=${report.alert_key} -->`);
  lines.push('');
  lines.push(`**Stand ${report.today}** — ${report.alert ? '⚠️ werk open' : '✅ niets due vandaag'}`);
  lines.push('');
  lines.push('| Post | Waarde |');
  lines.push('| --- | --- |');
  lines.push(`| Actieve Duitse Amazon-records | ${report.evidence.active_german_amazon_records} |`);
  lines.push(`| Geldig bewijs | ${report.evidence.usable} |`);
  lines.push(`| Verlopen bewijs | ${report.evidence.expired} |`);
  lines.push(`| Zonder Duits bewijs | ${report.evidence.missing} |`);
  lines.push(`| Eerste vervaldatum | ${report.evidence.first_expiry || '—'} (${report.evidence.runway_days ?? '—'} dagen) |`);
  lines.push(`| Te verversen bewijzen | ${report.capacity.proofs_to_renew} |`);
  lines.push(`| Capaciteit | ${report.capacity.per_day}/dag · ${report.capacity.days_of_work} dagen · ${report.capacity.capacity_sufficient ? 'toereikend' : '**tekort**'} |`);
  lines.push(`| Schema | ${report.capacity.first_renewal_date || '—'} → ${report.capacity.last_renewal_date || '—'} |`);
  lines.push(`| Vandaag te meten | **${report.due_today.ready}** (${report.due_today.blocked_by_cooldown} in cooldown) |`);
  lines.push('');
  lines.push('### Vervaldatums en inhaalmoment');
  lines.push('');
  lines.push('| Vervalt | Bewijzen | Waarvan enige koopoptie | Ingepland | Marge | Op tijd |');
  lines.push('| --- | --- | --- | --- | --- | --- |');
  for (const group of report.expiry_groups) {
    lines.push(`| ${group.expiry} | ${group.proofs} | ${group.only_german_option} | ${group.first_renewal_day || '—'} → ${group.last_renewal_day || '—'} | ${group.margin_days ?? '—'} d | ${group.on_time ? 'ja' : '**nee**'} |`);
  }
  lines.push('');
  lines.push(`Onderdelen met één Duitse koopoptie: **${report.risk.parts_with_a_single_german_option}** · nu al kwetsbaar: ${report.risk.parts_that_lose_the_only_option_within_21_days} (${report.risk.part_numbers.join(', ') || '—'}).`);
  lines.push('');
  lines.push(`Zonder Duits bewijs: **${report.missing_workstock.records}** kandidaten · ${report.missing_workstock.blocked_by_cooldown} in cooldown${report.missing_workstock.retry_after ? ` tot ${report.missing_workstock.retry_after}` : ''}.`);
  lines.push('');
  lines.push(`Piek voor spreiing: ${report.peak.before.proofs} op ${report.peak.before.date} · erna: ${report.peak.after.proofs} per dag.`);
  lines.push('');
  lines.push('### Wat dit issue wel en niet doet');
  lines.push('');
  lines.push('- Het rekent de bestaande DE-16-planning door. Het bezoekt geen Amazon-pagina en verlengt geen bewijs.');
  lines.push('- Een verversing vraagt nog steeds een geassisteerde browsenrun: `npm run queue:de16`, daarna de batch en `amazon_de_refresh.mjs --apply --phase DE-16`.');
  lines.push(`- Runbook: \`${report.actions.runbook}\`.`);
  lines.push('');
  lines.push('_Automatisch bijgewerkt door `.github/workflows/de-evidence-monitor.yml`._');
  return `${lines.join('\n')}\n`;
}

/**
 * What to do with the issue, given the marker of the previous run. No second
 * issue is ever created, and a comment is only written when the alert changes.
 *
 * @param {string|null} previousStateKey
 * @param {string|null} previousAlertKey
 * @param {Object} report
 * @returns {'create'|'update'|'comment'}
 */
export function decideIssueAction(previousStateKey, previousAlertKey, report) {
  if (!previousStateKey) return 'create';
  if (previousAlertKey && previousAlertKey !== report.alert_key && report.alert) return 'comment';
  if (previousAlertKey !== report.alert_key) return 'comment';
  return 'update';
}

/** Reads the marker out of an existing issue body. */
export function parseIssueState(body) {
  const match = /<!-- de17-monitor:state=(.*?) alert=(.*?) -->/.exec(String(body || ''));
  return { stateKey: match ? match[1] : null, alertKey: match ? match[2] : null };
}

async function githubRequest(url, token, init = {}) {
  const response = await fetch(url, {
    ...init,
    headers: {
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      'user-agent': 'stihl-decoder-de17-monitor'
    }
  });
  if (!response.ok) {
    const text = await response.text();
    throw new Error(`GitHub ${response.status}: ${text.slice(0, 300)}`);
  }
  return response.json();
}

/**
 * Keeps one issue up to date. Returns what happened, so the workflow log shows it.
 *
 * @param {Object} report
 * @param {{ token: string, repo: string, fetchImpl?: Function }} options
 */
export async function syncIssue(report, options) {
  const repo = options.repo;
  const token = options.token;
  const api = `https://api.github.com/repos/${repo}`;
  const body = renderIssueBody(report);

  const open = await githubRequest(`${api}/issues?state=open&per_page=100`, token);
  const existing = (Array.isArray(open) ? open : []).find(issue => !issue.pull_request
    && String(issue.body || '').includes(DE17_ISSUE_MARKER));

  if (!existing) {
    const created = await githubRequest(`${api}/issues`, token, {
      method: 'POST',
      body: JSON.stringify({ title: DE17_ISSUE_TITLE, body, labels: ['de-evidence-monitor'] })
    });
    return { action: 'create', issue: created.number, url: created.html_url };
  }

  const previous = parseIssueState(existing.body);
  const action = decideIssueAction(previous.stateKey, previous.alertKey, report);
  await githubRequest(`${api}/issues/${existing.number}`, token, {
    method: 'PATCH',
    body: JSON.stringify({ body })
  });
  if (action === 'comment') {
    await githubRequest(`${api}/issues/${existing.number}/comments`, token, {
      method: 'POST',
      body: JSON.stringify({
        body: report.alert
          ? `Stand ${report.today}: **${report.due_today.ready} ASIN's** klaar voor een browsenrun (${report.due_today.blocked_by_cooldown} in cooldown). Planning ${report.capacity.capacity_sufficient ? 'toereikend' : 'tekort'}.`
          : `Stand ${report.today}: niets due; de planning blijft ${report.capacity.capacity_sufficient ? 'toereikend' : 'tekort'}.`
      })
    });
  }
  return { action, issue: existing.number, url: existing.html_url };
}

async function main() {
  const nowArg = argValue('--now');
  const now = nowArg ? Date.parse(nowArg) : Date.now();
  const report = buildMonitorReport({
    registry: readJson(REGISTRY),
    ebay: readJson(EBAY),
    ledger: readJson(LEDGER),
    now,
    capacityPerDay: Number(argValue('--capacity') || 0) || undefined
  });

  const markdown = renderIssueBody(report);

  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n`);
  }

  if (process.argv.includes('--github-issue')) {
    const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
    const repo = process.env.GITHUB_REPOSITORY || 'gel2701/stihl-decoder';
    if (!token) {
      console.log('GITHUB_ISSUE_SKIPPED: geen GH_TOKEN/GITHUB_TOKEN in de omgeving.');
    } else {
      const result = await syncIssue(report, { token, repo });
      console.log(`GITHUB_ISSUE_${result.action.toUpperCase()}: #${result.issue} (${result.url})`);
    }
  }

  if (process.argv.includes('--json')) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  console.log(`Stand ${report.today}: ${report.evidence.usable} geldig · ${report.evidence.expired} verlopen · ${report.evidence.missing} zonder bewijs`);
  console.log(`Te meten vandaag: ${report.due_today.ready} (cooldown ${report.due_today.blocked_by_cooldown}) · schema ${report.capacity.first_renewal_date} → ${report.capacity.last_renewal_date}`);
  console.log(`Capaciteit ${report.capacity.per_day}/dag · ${report.capacity.days_of_work} dagen · ${report.capacity.capacity_sufficient ? 'toereikend' : 'TEKORT'}`);
  for (const group of report.expiry_groups) {
    console.log(`  vervalt ${group.expiry}: ${group.proofs} bewijzen (${group.only_german_option} enige optie) → gepland ${group.first_renewal_day} → ${group.last_renewal_day}, marge ${group.margin_days} d, op tijd ${group.on_time}`);
  }
  console.log(`Onderdelen met één Duitse koopoptie: ${report.risk.parts_with_a_single_german_option}`);
  console.log(`Zonder bewijs: ${report.missing_workstock.records} · cooldown ${report.missing_workstock.blocked_by_cooldown} · eerstvolgende hercontrole ${report.missing_workstock.retry_after || '—'}`);
  console.log(`Alert: ${report.alert ? 'JA, werk open' : 'nee, niets due'} (${report.alert_key})`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  await main();
}
