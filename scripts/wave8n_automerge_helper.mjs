#!/usr/bin/env node
/**
 * scripts/wave8n_automerge_helper.mjs
 *
 * Wave 8N §2 — Safe autonomous CI verification, controlled squash-merge gate,
 * post-deploy Render live validation, and daily commercial summary generator.
 *
 * Strictly obeys repository rulesets & branch protection:
 *  - Never passes `--admin` or bypasses required checks.
 *  - Waits for every required status check (`node-contract-tests`,
 *    `browser-e2e`, `trust-audit`, `quality-gate`) on the exact head SHA.
 *  - Halts cleanly (exit 0 with `HALTED_*` report status or exit 1 on CI error)
 *    if checks fail, branch conflicts, or repository permissions deny merge.
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const REQUIRED_CHECKS = ['quality-gate', 'node-contract-tests', 'browser-e2e', 'trust-audit'];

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

async function waitForRequiredChecks(repo, headSha, timeoutMs = 10 * 60 * 1000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const raw = gh(['api', `repos/${repo}/commits/${headSha}/check-runs`], true);
    const parsed = raw ? JSON.parse(raw) : { check_runs: [] };
    const runs = Array.isArray(parsed.check_runs) ? parsed.check_runs : [];

    const byName = new Map();
    for (const run of runs) {
      const prev = byName.get(run.name);
      if (!prev || Number(run.id) > Number(prev.id)) byName.set(run.name, run);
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
        states[name] = run.status;
        allCompleted = false;
      } else {
        states[name] = run.conclusion;
        if (!['success', 'neutral', 'skipped'].includes(run.conclusion)) {
          anyFailed = true;
        }
      }
    }

    if (anyFailed) return { ready: false, reason: 'REQUIRED_CHECK_FAILED', checks: states };
    if (allCompleted) return { ready: true, reason: 'ALL_REQUIRED_CHECKS_GREEN', checks: states };
    await sleep(20000);
  }
  return { ready: false, reason: 'CI_TIMEOUT', checks: {} };
}

async function waitForLiveCommit(baseUrl, expectedShaPrefix, timeoutMs = 6 * 60 * 1000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) {
        const body = await res.json();
        const liveSha = String(body?.commit || body?.git_commit || body?.version || '');
        if (!expectedShaPrefix || liveSha.startsWith(expectedShaPrefix)) {
          return { synced: true, health: body };
        }
      }
    } catch {
      // keep polling until deadline
    }
    await sleep(15000);
  }
  return { synced: false, health: null };
}

async function main() {
  const repo = readArg('--repo', process.env.GITHUB_REPOSITORY);
  const prNumber = readArg('--pr');
  const headSha = readArg('--sha');
  const baseUrl = readArg('--base-url', 'https://www.stihldecoder.nl');
  const allowMerge = readArg('--auto-merge', 'false') === 'true';
  const outPath = readArg('--out', 'output/dual-market/AUTONOMOUS_RELEASE_REPORT.json');

  const summary = {
    schema_version: 'wave8n-autonomous-release-v1',
    generated_at: new Date().toISOString(),
    repo,
    pr_number: prNumber || null,
    head_sha: headSha || null,
    auto_merge_requested: allowMerge,
    ci_result: null,
    merge_status: 'NOT_ATTEMPTED',
    live_validation: null
  };

  if (repo && headSha && prNumber) {
    summary.ci_result = await waitForRequiredChecks(repo, headSha);
    if (!summary.ci_result.ready) {
      summary.merge_status = `HALTED_${summary.ci_result.reason}`;
    } else if (!allowMerge) {
      summary.merge_status = 'CI_GREEN_AUTO_MERGE_DISABLED';
    } else {
      const prMetaRaw = gh(['pr', 'view', prNumber, '--repo', repo, '--json', 'mergeable,mergeStateStatus,state'], true);
      const prMeta = prMetaRaw ? JSON.parse(prMetaRaw) : null;
      if (!prMeta || prMeta.state !== 'OPEN') {
        summary.merge_status = `HALTED_PR_STATE_${prMeta?.state || 'UNKNOWN'}`;
      } else if (prMeta.mergeable !== 'MERGEABLE') {
        summary.merge_status = `HALTED_NOT_MERGEABLE_${prMeta.mergeable}`;
      } else {
        const mergedOut = gh(['pr', 'merge', prNumber, '--repo', repo, '--squash', '--delete-branch'], true);
        if (mergedOut !== null) {
          summary.merge_status = 'MERGED_SQUASH';
          const mergeShaRaw = gh(['api', `repos/${repo}/commits/main`, '--jq', '.sha'], true);
          const shortSha = mergeShaRaw ? mergeShaRaw.slice(0, 7) : '';
          summary.merged_main_sha = mergeShaRaw || null;
          const liveWait = await waitForLiveCommit(baseUrl, shortSha);
          summary.live_validation = {
            render_synced: liveWait.synced,
            health_status: liveWait.health?.status || null
          };
          if (liveWait.synced) {
            try {
              execFileSync('node', ['scripts/check_live_sitemaps.mjs'], { stdio: 'inherit' });
              summary.live_validation.sitemaps_ok = true;
            } catch {
              summary.live_validation.sitemaps_ok = false;
            }
          }
        } else {
          summary.merge_status = 'HALTED_MERGE_PERMISSION_OR_RULESET';
        }
      }
    }
  }

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, `${JSON.stringify(summary, null, 2)}\n`);
  console.log(JSON.stringify(summary, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
