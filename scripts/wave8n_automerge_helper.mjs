#!/usr/bin/env node
/**
 * scripts/wave8n_automerge_helper.mjs
 *
 * Wave 8O §2 — Strict autonomous CI verification, controlled squash-merge gate,
 * post-deploy Render `/api/version` + `/api/database-monitor/coverage.json` +
 * sitemap/DE4 production validation, and explicit failure reporting.
 *
 * Strictly obeys repository rulesets & branch protection (ruleset 24070855):
 *  - Never passes `--admin` or bypasses required checks.
 *  - Requires ALL required checks (`quality-gate`, `node-contract-tests`,
 *    `browser-e2e`, `trust-audit`) to conclude strictly `'success'` (NEVER
 *    accepts `'neutral'` or `'skipped'`).
 *  - Re-verifies exact `headRefOid === headSha` and clean mergeable state
 *    immediately before merging with `--match-head-commit`.
 *  - Verifies deployed `/api/version` commit + commercial coverage after merge.
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export const REQUIRED_CHECKS = Object.freeze([
  'quality-gate',
  'node-contract-tests',
  'browser-e2e',
  'trust-audit'
]);

function readArg(prefix, fallback = null) {
  const hit = process.argv.slice(2).find((a) => a.startsWith(`${prefix}=`));
  return hit ? hit.slice(prefix.length + 1) : fallback;
}

function gh(args, allowFail = false) {
  try {
    return execFileSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  } catch (err) {
    if (allowFail) return null;
    throw new Error(`gh ${args.join(' ')} failed: ${err.stderr || err.message}`);
  }
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * Pure gate evaluator exported for contract testing. Strictly accepts ONLY
 * `conclusion === 'success'` for every check in `REQUIRED_CHECKS`.
 *
 * @param {Array<Object>} checkRuns
 * @returns {{ ready: boolean, anyFailed: boolean, allCompleted: boolean, reason: string, checks: Object }}
 */
export function evaluateStrictRequiredChecks(checkRuns = []) {
  const byName = new Map();
  for (const run of (Array.isArray(checkRuns) ? checkRuns : [])) {
    if (!run?.name) continue;
    const prev = byName.get(run.name);
    if (!prev || Number(run.id) > Number(prev.id)) {
      byName.set(run.name, run);
    }
  }

  const states = {};
  let anyFailed = false;
  let allCompleted = true;

  for (const name of REQUIRED_CHECKS) {
    const run = byName.get(name);
    if (!run) {
      states[name] = 'missing';
      allCompleted = false;
    } else if (run.status !== 'completed') {
      states[name] = run.status || 'pending';
      allCompleted = false;
    } else {
      states[name] = run.conclusion || 'unknown';
      // Wave 8O §2: strictly `'success'` only — `'neutral'` or `'skipped'` must NOT pass.
      if (run.conclusion !== 'success') {
        anyFailed = true;
      }
    }
  }

  if (anyFailed) {
    return { ready: false, anyFailed: true, allCompleted, reason: 'REQUIRED_CHECK_NOT_SUCCESS', checks: states };
  }
  if (!allCompleted) {
    return { ready: false, anyFailed: false, allCompleted: false, reason: 'CHECKS_PENDING', checks: states };
  }
  return { ready: true, anyFailed: false, allCompleted: true, reason: 'ALL_REQUIRED_CHECKS_GREEN', checks: states };
}

/**
 * Verifies PR head SHA, state, and branch-policy mergeability immediately prior
 * to executing `gh pr merge`.
 */
export function verifyPreMergeSafetyGate(prMeta, expectedHeadSha) {
  if (!prMeta || typeof prMeta !== 'object') {
    return { ok: false, reason: 'HALTED_PR_UNAVAILABLE' };
  }
  if (prMeta.state !== 'OPEN') {
    return { ok: false, reason: `HALTED_PR_STATE_${prMeta.state || 'UNKNOWN'}` };
  }
  if (!expectedHeadSha || prMeta.headRefOid !== expectedHeadSha) {
    return { ok: false, reason: 'HALTED_HEAD_SHA_CHANGED' };
  }
  if (prMeta.mergeable !== 'MERGEABLE') {
    return { ok: false, reason: `HALTED_NOT_MERGEABLE_${prMeta.mergeable || 'UNKNOWN'}` };
  }
  if (!['CLEAN', 'HAS_HOOKS'].includes(String(prMeta.mergeStateStatus || ''))) {
    return { ok: false, reason: `HALTED_MERGE_STATE_${prMeta.mergeStateStatus || 'UNKNOWN'}` };
  }
  return { ok: true, reason: 'PRE_MERGE_SAFE' };
}

async function waitForRequiredChecks(repo, headSha, timeoutMs = 12 * 60 * 1000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const raw = gh(['api', `repos/${repo}/commits/${headSha}/check-runs`], true);
    const parsed = raw ? JSON.parse(raw) : { check_runs: [] };
    const evalRes = evaluateStrictRequiredChecks(parsed.check_runs || []);
    if (evalRes.anyFailed || evalRes.ready) {
      return { ready: evalRes.ready, reason: evalRes.reason, checks: evalRes.checks };
    }
    await sleep(20000);
  }
  return { ready: false, reason: 'CI_TIMEOUT', checks: {} };
}

async function waitForLiveCommit(baseUrl, expectedShaPrefix, timeoutMs = 8 * 60 * 1000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/api/version`);
      if (res.ok) {
        const body = await res.json();
        const liveSha = String(body?.commit || '');
        if ((!expectedShaPrefix || liveSha.startsWith(expectedShaPrefix)) && body?.database?.connected === true) {
          return { synced: true, version: body };
        }
      }
    } catch {
      // keep polling until deadline
    }
    await sleep(15000);
  }
  return { synced: false, version: null };
}

async function main() {
  const repo = readArg('--repo', process.env.GITHUB_REPOSITORY);
  const prNumber = readArg('--pr');
  const headSha = readArg('--sha');
  const baseUrl = readArg('--base-url', 'https://www.stihldecoder.nl');
  const allowMerge = readArg('--auto-merge', 'false') === 'true';
  const outPath = readArg('--out', 'output/dual-market/AUTONOMOUS_RELEASE_REPORT.json');

  const summary = {
    schema_version: 'wave8o-autonomous-release-v2',
    started_at: new Date().toISOString(),
    generated_at: null,
    repo,
    pr_number: prNumber || null,
    head_sha: headSha || null,
    auto_merge_requested: allowMerge,
    ci_result: null,
    pre_merge_gate: null,
    merge_status: 'NOT_ATTEMPTED',
    live_validation: null,
    failure_reason: null
  };

  let exitCode = 0;

  if (repo && headSha && prNumber) {
    summary.ci_result = await waitForRequiredChecks(repo, headSha);
    if (!summary.ci_result.ready) {
      summary.merge_status = `HALTED_${summary.ci_result.reason}`;
      summary.failure_reason = `CI required checks did not succeed cleanly: ${JSON.stringify(summary.ci_result.checks)}`;
      exitCode = 1;
    } else if (!allowMerge) {
      summary.merge_status = 'CI_GREEN_AUTO_MERGE_DISABLED';
    } else {
      // Re-verify PR head SHA, conflict state, and CI right before merging (allow brief GitHub mergeable settle)
      let prMeta = null;
      for (let attempt = 0; attempt < 4; attempt++) {
        const prMetaRaw = gh(['pr', 'view', prNumber, '--repo', repo, '--json', 'headRefOid,mergeable,mergeStateStatus,state'], true);
        prMeta = prMetaRaw ? JSON.parse(prMetaRaw) : null;
        if (!prMeta || (prMeta.mergeable !== 'UNKNOWN' && prMeta.mergeStateStatus !== 'UNKNOWN')) break;
        await sleep(8000);
      }
      const preGate = verifyPreMergeSafetyGate(prMeta, headSha);
      summary.pre_merge_gate = preGate;

      if (!preGate.ok) {
        summary.merge_status = preGate.reason;
        if (preGate.reason === 'HALTED_MERGE_STATE_BLOCKED') {
          summary.merge_status = 'HALTED_MERGE_PERMISSION_OR_RULESET';
        }
        summary.failure_reason = `Pre-merge gate stopped safely (${preGate.reason}; mergeState=${prMeta?.mergeStateStatus || 'unknown'})`;
        exitCode = 1;
      } else {
        // Re-check strict CI one final time on verified headSha before squash-merge
        const finalRunsRaw = gh(['api', `repos/${repo}/commits/${headSha}/check-runs`], true);
        const finalEval = evaluateStrictRequiredChecks(finalRunsRaw ? JSON.parse(finalRunsRaw).check_runs : []);
        if (!finalEval.ready) {
          summary.merge_status = `HALTED_${finalEval.reason}`;
          summary.failure_reason = `Final head check verification failed: ${JSON.stringify(finalEval.checks)}`;
          exitCode = 1;
        } else {
          const mergedOut = gh([
            'pr', 'merge', prNumber,
            '--repo', repo,
            '--squash',
            '--delete-branch',
            '--match-head-commit', headSha
          ], true);
          if (mergedOut !== null) {
            summary.merge_status = 'MERGED_SQUASH';
            const mergeShaRaw = gh(['api', `repos/${repo}/commits/main`, '--jq', '.sha'], true);
            const shortSha = mergeShaRaw ? mergeShaRaw.slice(0, 7) : '';
            summary.merged_main_sha = mergeShaRaw || null;
            const liveWait = await waitForLiveCommit(baseUrl, shortSha);

            let liveCoverage = null;
            try {
              const covRes = await fetch(`${baseUrl}/api/database-monitor/coverage.json`);
              if (covRes.ok) {
                const cov = await covRes.json();
                liveCoverage = {
                  combined_unique_parts: cov?.combined?.published_unique_parts_with_buy_option
                    ?? cov?.combined?.store_unique_parts_with_buy_option
                    ?? null,
                  country_union_unique_parts: cov?.combined?.country_union_unique_parts ?? cov?.markets?.overlap?.country_union_unique_parts ?? null,
                  discrepancy_parts: cov?.combined?.discrepancy_parts ?? null,
                  nl_unique_parts: cov?.markets?.nl?.unique_parts ?? null,
                  de_unique_parts: cov?.markets?.de?.unique_parts ?? null,
                  ebay_active_offers: cov?.ebay?.store_active_offers ?? null,
                  amazon_active_offers: cov?.amazon?.active_offers ?? null
                };
              }
            } catch {
              liveCoverage = null;
            }

            let sitemapsOk = false;
            let de4Ok = false;
            if (liveWait.synced) {
              try {
                execFileSync('node', ['scripts/check_live_sitemaps.mjs'], { stdio: 'inherit' });
                sitemapsOk = true;
              } catch {
                sitemapsOk = false;
              }
              try {
                execFileSync('node', ['scripts/de4_production_verification.mjs', '--base', baseUrl, '--fail-on-blockers'], {
                  stdio: 'inherit',
                  env: { ...process.env, DE_INDEX_APPROVED: 'true' }
                });
                de4Ok = true;
              } catch {
                de4Ok = false;
              }
            }

            summary.live_validation = {
              render_synced: liveWait.synced,
              deployed_commit: liveWait.version?.commit || null,
              database_connected: liveWait.version?.database?.connected ?? null,
              coverage: liveCoverage,
              sitemaps_ok: sitemapsOk,
              de4_ok: de4Ok
            };

            if (!liveWait.synced || !sitemapsOk || !de4Ok) {
              summary.failure_reason = `Post-merge live validation failed (synced=${liveWait.synced}, sitemaps=${sitemapsOk}, de4=${de4Ok})`;
              exitCode = 1;
            }
          } else {
            summary.merge_status = 'HALTED_MERGE_PERMISSION_OR_RULESET';
            summary.failure_reason = 'Repository token or ruleset blocked gh pr merge';
            exitCode = 1;
          }
        }
      }
    }
  }

  summary.generated_at = new Date().toISOString();
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, `${JSON.stringify(summary, null, 2)}\n`);
  console.log(JSON.stringify(summary, null, 2));
  if (exitCode !== 0) process.exit(exitCode);
}

const isCliEntry = process.argv[1] && path.resolve(process.argv[1]).endsWith('wave8n_automerge_helper.mjs');
if (isCliEntry) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
