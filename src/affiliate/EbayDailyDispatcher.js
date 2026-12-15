/**
 * src/affiliate/EbayDailyDispatcher.js
 *
 * Wave 10E §2 — Render-side dispatcher for the daily eBay commercial run.
 *
 * Measured platform behaviour: GitHub's cron in this repository does not start
 * on time. `gsc-weekly.yml` (cron `0 5 * * 1`) produced scheduled runs at
 * 16:43Z and 22:04Z, and `de-evidence-refresh.yml` (cron `20 4 * * *`) at
 * 19:15Z and 21:09Z. Delays of many hours, not minutes. The daily eBay workflow
 * produced no scheduled run at all. A GitHub-only trigger is therefore not a
 * reliable scheduler for the 08:30Z quota window.
 *
 * This dispatcher runs inside the existing Render web service, which already
 * runs an interval scheduler for the Amazon engine. It asks the same tested
 * decision (`evaluateDispatchWatchdog`) and calls GitHub's workflow-dispatch
 * API once per quota window at most. It is switched off until the owner sets
 * the two environment variables, so nothing changes in production by itself.
 */

import { evaluateDispatchWatchdog, buildDispatchInputs, EBAY_DAILY_WORKFLOW_FILE } from './EbayDispatchWatchdog.js';

export const DISPATCHER_SCHEMA_VERSION = 'wave10e-ebay-daily-dispatcher-v1';

/**
 * Read the dispatcher configuration from the environment.
 *
 * @param {Object} [env]
 * @returns {{ enabled: boolean, reason: string|null, token: string|null, repo: string, workflowFile: string, baseBranch: string, intervalMinutes: number }}
 */
export function readDispatcherConfig(env = process.env) {
  const enabledFlag = String(env.EBAY_DAILY_DISPATCH_ENABLED || '').trim().toLowerCase() === 'true';
  const token = String(env.EBAY_DAILY_DISPATCH_TOKEN || '').trim() || null;
  const repo = String(env.GITHUB_REPOSITORY || 'gel2701/stihl-decoder').trim();
  const intervalMinutes = Number(env.EBAY_DAILY_DISPATCH_INTERVAL_MINUTES || 30);
  const base = {
    token,
    repo,
    workflowFile: EBAY_DAILY_WORKFLOW_FILE,
    baseBranch: String(env.EBAY_DAILY_DISPATCH_BRANCH || 'main').trim(),
    intervalMinutes: Number.isFinite(intervalMinutes) && intervalMinutes >= 15 ? intervalMinutes : 30
  };
  if (!enabledFlag) return { ...base, enabled: false, reason: 'DISPATCHER_DISABLED' };
  if (!token) return { ...base, enabled: false, reason: 'MISSING_EBAY_DAILY_DISPATCH_TOKEN' };
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) return { ...base, enabled: false, reason: 'INVALID_GITHUB_REPOSITORY' };
  return { ...base, enabled: true, reason: null };
}

async function githubJson(fetchImpl, url, { token, method = 'GET', body = null } = {}) {
  const res = await fetchImpl(url, {
    method,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      ...(body ? { 'Content-Type': 'application/json' } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  });
  if (!res.ok) {
    const text = typeof res.text === 'function' ? await res.text() : '';
    throw new Error(`GitHub ${method} ${url} failed with ${res.status}: ${String(text).slice(0, 200)}`);
  }
  if (method === 'POST') return null;
  return res.json();
}

/**
 * One dispatcher tick: read the recent runs, decide, dispatch at most once.
 *
 * Never throws: a scheduler in a web process must not crash the service.
 *
 * @param {Object} params
 * @param {Function} params.fetchImpl
 * @param {Object} params.config from `readDispatcherConfig`
 * @param {Date|string|number} [params.now]
 * @param {Function} [params.log]
 * @returns {Promise<Object>} report
 */
export async function runDispatcherTick({ fetchImpl, config, now = new Date(), log = () => {} } = {}) {
  const report = {
    schema_version: DISPATCHER_SCHEMA_VERSION,
    generated_at: new Date().toISOString(),
    repo: config?.repo || null,
    workflow: config?.workflowFile || EBAY_DAILY_WORKFLOW_FILE,
    enabled: Boolean(config?.enabled),
    disabled_reason: config?.enabled ? null : config?.reason || 'UNKNOWN',
    runs_checked: 0,
    should_dispatch: false,
    reason: null,
    dispatched: false,
    error: null
  };
  if (!config?.enabled) return report;
  if (typeof fetchImpl !== 'function') {
    report.error = 'NO_FETCH_IMPLEMENTATION';
    return report;
  }

  try {
    const url = `https://api.github.com/repos/${config.repo}/actions/workflows/${config.workflowFile}/runs`
      + `?branch=${encodeURIComponent(config.baseBranch)}&per_page=20`;
    const payload = await githubJson(fetchImpl, url, { token: config.token });
    const runs = Array.isArray(payload?.workflow_runs) ? payload.workflow_runs : [];
    report.runs_checked = runs.length;

    const decision = evaluateDispatchWatchdog({ runs, now });
    report.should_dispatch = decision.should_dispatch;
    report.reason = decision.reason;
    report.window_start_utc = decision.window_start_utc;
    report.primary_slot_utc = decision.primary_slot_utc;

    if (decision.should_dispatch) {
      const dispatchUrl = `https://api.github.com/repos/${config.repo}/actions/workflows/${config.workflowFile}/dispatches`;
      await githubJson(fetchImpl, dispatchUrl, {
        token: config.token,
        method: 'POST',
        body: { ref: config.baseBranch, inputs: buildDispatchInputs() }
      });
      report.dispatched = true;
    }
  } catch (error) {
    report.error = String(error?.message || error);
  }

  log(`[ebay-daily-dispatch] runs=${report.runs_checked} decision=${report.reason} dispatched=${report.dispatched}${report.error ? ` error=${report.error}` : ''}`);
  return report;
}

/**
 * Start the interval. Returns a stop function. Refuses to start twice.
 *
 * @param {Object} params
 * @param {Object} [params.env]
 * @param {Function} [params.fetchImpl]
 * @param {Function} [params.log]
 * @returns {{ started: boolean, reason: string|null, intervalMinutes: number|null, stop: Function }}
 */
export function startEbayDailyDispatchScheduler({ env = process.env, fetchImpl = globalThis.fetch, log = () => {} } = {}) {
  const config = readDispatcherConfig(env);
  if (!config.enabled) {
    log(`[ebay-daily-dispatch] disabled (${config.reason})`);
    return { started: false, reason: config.reason, intervalMinutes: null, stop: () => {} };
  }
  const timer = setInterval(() => {
    runDispatcherTick({ fetchImpl, config, log }).catch(error => {
      log(`[ebay-daily-dispatch] tick failed: ${error?.message || error}`);
    });
  }, config.intervalMinutes * 60 * 1000);
  if (typeof timer.unref === 'function') timer.unref();
  runDispatcherTick({ fetchImpl, config, log }).catch(() => {});
  log(`[ebay-daily-dispatch] scheduler enabled: every ${config.intervalMinutes} minutes for ${config.repo}`);
  return {
    started: true,
    reason: null,
    intervalMinutes: config.intervalMinutes,
    stop: () => clearInterval(timer)
  };
}
