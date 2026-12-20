#!/usr/bin/env node
/**
 * Phase 131A — reproducible local runtime benchmark.
 *
 * Starts the production server on a private port, using the local SQLite
 * database and a temporary copy of the committed eBay store as the runtime
 * store (so the German repository-evidence fallback is exercised exactly as it
 * is on Render). Measures startup, RSS/VmHWM and cold/warm endpoint latency.
 *
 * Usage: node scripts/phase131a_runtime_benchmark.mjs --label baseline --out output/phase131a/runtime_baseline.json
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = (name, fallback) => {
  const key = name.endsWith('=') ? name : `${name}=`;
  const hit = process.argv.find((value) => value.startsWith(key));
  return hit ? hit.slice(key.length) : fallback;
};
const label = arg('--label=', 'run');
const outPath = arg('--out=', `output/phase131a/runtime_${label}.json`);
const port = Number(arg('--port=', '3013'));
const host = '127.0.0.1';

function readStatus(pid) {
  const result = { rss_kb: null, vmhwm_kb: null, vmsize_kb: null };
  try {
    const status = fs.readFileSync(`/proc/${pid}/status`, 'utf8');
    const pick = (key) => {
      const match = status.match(new RegExp(`^${key}:\\s+(\\d+)`, 'm'));
      return match ? Number(match[1]) : null;
    };
    result.rss_kb = pick('VmRSS');
    result.vmhwm_kb = pick('VmHWM');
    result.vmsize_kb = pick('VmSize');
  } catch {
    // Process may have exited.
  }
  return result;
}

function request(pathname, timeoutMs = 120000) {
  return new Promise((resolve) => {
    const started = process.hrtime.bigint();
    const req = http.get({ host, port, path: pathname, headers: { 'accept-encoding': 'identity' } }, (res) => {
      let bytes = 0;
      res.on('data', (chunk) => { bytes += chunk.length; });
      res.on('end', () => {
        const ms = Number(process.hrtime.bigint() - started) / 1e6;
        resolve({ path: pathname, status: res.statusCode, bytes, ms: Number(ms.toFixed(1)) });
      });
    });
    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error(`timeout after ${timeoutMs}ms`));
    });
    req.on('error', (error) => {
      const ms = Number(process.hrtime.bigint() - started) / 1e6;
      resolve({ path: pathname, status: 0, bytes: 0, ms: Number(ms.toFixed(1)), error: error.message });
    });
  });
}

async function waitForReady(pid, timeoutMs = 90000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const probe = await request('/api/version', 1500);
    if (probe.status === 200) return { startup_ms: Date.now() - started, version: probe };
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('Server did not become ready in time');
}

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase131a-bench-'));
const runtimeStore = path.join(tmpDir, 'ebay_offers.json');
const committedStore = path.join(ROOT, 'data', 'affiliate', 'ebay_offers.json');
fs.copyFileSync(committedStore, runtimeStore);

const env = {
  ...process.env,
  PORT: String(port),
  NODE_ENV: 'production',
  DATABASE_PATH: path.join(ROOT, 'data', 'stihl_database.db'),
  EBAY_ENABLED: 'true',
  EBAY_EPN_CAMPAIGN_ID: '5339245312',
  EBAY_CLIENT_ID: 'phase131a-benchmark-client',
  EBAY_CLIENT_SECRET: 'phase131a-benchmark-secret',
  EBAY_OFFER_STORE_PATH: runtimeStore,
  AMAZON_DIRECT_ASIN_ENABLED: 'true'
};

let stdout = '';
let stderr = '';
const child = spawn(process.execPath, ['server.js'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
child.stdout.on('data', (chunk) => { stdout += chunk.toString(); });
child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });

const report = {
  schema_version: 'phase131a-runtime-benchmark-v1',
  label,
  measured_at: new Date().toISOString(),
  environment: {
    node: process.version,
    platform: process.platform,
    port,
    database_path: env.DATABASE_PATH,
    runtime_store: 'temporary copy of data/affiliate/ebay_offers.json',
    ebay_provider_enabled: true,
    amazon_direct_asin_enabled: true
  },
  startup_ms: null,
  version: null,
  memory: {},
  requests: {},
  errors: []
};

try {
  const ready = await waitForReady(child.pid);
  report.startup_ms = ready.startup_ms;
  report.memory.after_ready = readStatus(child.pid);
  report.version = JSON.parse(await new Promise((resolve, reject) => {
    http.get({ host, port, path: '/api/version' }, (res) => {
      let body = '';
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => resolve(body));
    }).on('error', reject);
  }));

  const firstPass = [
    '/',
    '/api/database-monitor/coverage.json',
    '/api/database-monitor/buyable-parts.json',
    '/api/database-monitor/analytics-summary.json',
    '/database-monitor/',
    '/onderdeelnummer/',
    '/de/',
    '/stihl-paspoort/',
    '/de/maschinenpass/',
    '/de/meine-maschinen/'
  ];
  report.requests.first_pass = [];
  for (const pathname of firstPass) {
    const row = await request(pathname);
    report.requests.first_pass.push(row);
    if (row.status !== 200) report.errors.push(`first pass ${pathname}: status ${row.status}${row.error ? ` (${row.error})` : ''}`);
  }
  report.memory.after_first_pass = readStatus(child.pid);

  const secondPass = [
    '/',
    '/api/database-monitor/coverage.json',
    '/api/database-monitor/buyable-parts.json',
    '/api/database-monitor/analytics-summary.json',
    '/onderdeelnummer/',
    '/de/'
  ];
  report.requests.second_pass = [];
  for (const pathname of secondPass) {
    const row = await request(pathname);
    report.requests.second_pass.push(row);
    if (row.status !== 200) report.errors.push(`second pass ${pathname}: status ${row.status}${row.error ? ` (${row.error})` : ''}`);
  }
  report.memory.after_second_pass = readStatus(child.pid);
} catch (error) {
  report.errors.push(error.message);
} finally {
  try { child.kill('SIGTERM'); } catch { /* ignore */ }
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch { /* ignore */ }
      resolve();
    }, 5000);
    child.once('exit', () => { clearTimeout(timer); resolve(); });
  });
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { /* ignore */ }
}

report.server_log_tail = {
  stdout: stdout.slice(-2000),
  stderr: stderr.slice(-2000)
};

const absOut = path.resolve(ROOT, outPath);
fs.mkdirSync(path.dirname(absOut), { recursive: true });
fs.writeFileSync(absOut, JSON.stringify(report, null, 2) + '\n', 'utf8');
console.log(JSON.stringify({
  out: path.relative(ROOT, absOut),
  startup_ms: report.startup_ms,
  memory: report.memory,
  first_pass: report.requests.first_pass,
  second_pass: report.requests.second_pass,
  errors: report.errors
}, null, 2));
if (report.errors.length > 0) process.exitCode = 1;
