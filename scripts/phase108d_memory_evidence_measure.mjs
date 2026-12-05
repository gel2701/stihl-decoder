#!/usr/bin/env node
/**
 * scripts/phase108d_memory_evidence_measure.mjs
 *
 * Phase 108D — measures what can actually be measured from this workspace:
 *   - the real container cgroup reading (limit, usage, OOM counters);
 *   - the peak container usage while the Phase 108D memory-safety suite runs;
 *   - the 146 NEEDS_EVIDENCE evidence records already recovered;
 *   - the queue_50 checkpoint visibility (Render disk, not readable here);
 *   - the eBay Browse API quota (not readable here without credentials);
 *   - the Amazon activation-first route split with and without Creators keys.
 *
 * It spends zero eBay/Amazon API requests. Live activation itself requires the
 * Render Shell run documented in PHASE108D_PRODUCTION_MEMORY_EVIDENCE_ACTIVATION_REPORT.md.
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { ContainerMemoryGuard, readContainerMemory } from '../src/affiliate/ContainerMemoryGuard.js';
import { inspectAmazonActivationFirst } from '../src/affiliate/AmazonActivationFirst.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'reports');
fs.mkdirSync(OUT_DIR, { recursive: true });

const readJson = (file, fallback = null) => {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
};
const writeJsonAtomic = (file, value) => {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, file);
};

function runSuiteWithMemorySampling(testFile) {
  return new Promise(resolve => {
    const initial = readContainerMemory();
    let peakUsage = Number.isFinite(initial.usage_mb) ? initial.usage_mb : null;
    let peakRss = null;
    const timer = setInterval(() => {
      const sample = readContainerMemory();
      if (Number.isFinite(sample.usage_mb)) peakUsage = Math.max(peakUsage ?? 0, sample.usage_mb);
    }, 100);
    timer.unref?.();

    const child = spawn(process.execPath, ['--test', testFile], {
      cwd: ROOT,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    const rssTimer = setInterval(() => {
      try {
        const status = fs.readFileSync(`/proc/${child.pid}/status`, 'utf8');
        const match = status.match(/VmRSS:\s+(\d+)\s+kB/);
        if (match) peakRss = Math.max(peakRss ?? 0, Math.round(Number(match[1]) / 1024));
      } catch {
        // process already gone
      }
    }, 100);
    rssTimer.unref?.();

    child.on('close', code => {
      clearInterval(timer);
      clearInterval(rssTimer);
      resolve({ code, stdout, stderr, peak_usage_mb: peakUsage, peak_child_rss_mb: peakRss });
    });
  });
}

async function main() {
  const testFile = 'tests/phase108d_container_memory.test.js';
  const suite = await runSuiteWithMemorySampling(testFile);
  const summaryLine = (suite.stdout.match(/^ℹ (tests|pass|fail) \d+$/gm) || []).join(' | ');

  const guard = new ContainerMemoryGuard({ reserveMb: 64, minAvailableMb: 96 });
  const probe = guard.check('MEASUREMENT');

  const enrich = readJson(path.join(ROOT, 'output/phase108/enriched_ebay_146_candidates.json'), {});
  const candidates = Array.isArray(enrich.candidates) ? enrich.candidates : [];
  const evidenceSummary = {
    candidates_total: candidates.length,
    with_ghs_source: candidates.filter(c => c.independent_evidence?.ghs_source_url).length,
    with_dealer_source: candidates.filter(c => c.independent_evidence?.dealer_source_url).length,
    with_validated_gtin: candidates.filter(c => (c.independent_evidence?.validated_gtins || []).length > 0).length,
    ready_for_reverify: candidates.filter(c => c.status === 'READY_FOR_REVERIFY').length,
    still_needs_evidence: candidates.filter(c => c.status === 'NEEDS_EVIDENCE').length,
    source: 'output/phase108/enriched_ebay_146_candidates.json'
  };

  const queue50Checkpoint = process.env.PHASE107_QUEUE50_CHECKPOINT
    || '/var/data/phase107/batches/queue_50_progress.json';
  const queue50 = fs.existsSync(queue50Checkpoint)
    ? (() => {
      const doc = readJson(queue50Checkpoint, {});
      return {
        status: 'READABLE',
        path: queue50Checkpoint,
        processed_parts: Array.isArray(doc.processed_parts) ? doc.processed_parts.length : null,
        complete: doc.complete ?? null
      };
    })()
    : {
      status: 'NOT_READABLE_FROM_WORKSPACE',
      path: queue50Checkpoint,
      note: 'Render persistent disk; the checkpoint must be kept and resumed in Render Shell.'
    };

  const phase108 = readJson(path.join(ROOT, 'output/phase108/PHASE108_ACTIVATION.json'), {});
  const report = {
    phase: '108d',
    generated_at: new Date().toISOString(),
    workspace: ROOT,
    container_memory: {
      reading: probe,
      container_peak_usage_mb: suite.peak_usage_mb,
      test_process_peak_rss_mb: suite.peak_child_rss_mb,
      measured_during: testFile,
      suite: {
        exit_code: suite.code,
        summary: summaryLine || null
      }
    },
    evidence_records: evidenceSummary,
    queue_50_checkpoint: queue50,
    api_quota: {
      ebay_browse_calls: 0,
      ebay_quota: 'NOT_MEASURED_FROM_WORKSPACE',
      reason: 'EBAY_CLIENT_ID / EBAY_CLIENT_SECRET / EBAY_EPN_CAMPAIGN_ID are not present in this workspace.',
      amazon_creators_calls: 0
    },
    activation_this_workspace: {
      new_active_offers: 0,
      new_buyable_parts: 0,
      reason: 'No live marketplace credentials and no Render Shell access; no activation is claimed without an executed live run.'
    },
    amazon_activation_first: {
      without_creators: inspectAmazonActivationFirst({}),
      with_creators_fields_present: inspectAmazonActivationFirst({
        AMAZON_CREATORS_CLIENT_ID: 'present',
        AMAZON_CREATORS_CLIENT_SECRET: 'present'
      })
    },
    phase108_reference: {
      combined_unique_parts: phase108?.after?.combined_unique_parts ?? null,
      amazon_active_total: phase108?.after?.amazon_active_total ?? null,
      ebay_active_total: phase108?.after?.ebay_active_total ?? null
    }
  };

  writeJsonAtomic(path.join(OUT_DIR, 'phase108d_memory_evidence.json'), report);
  console.log(JSON.stringify({
    container_source: probe.source,
    container_limit_mb: probe.container_limit_mb,
    container_usage_mb: probe.container_usage_mb,
    container_peak_usage_mb: suite.peak_usage_mb,
    available_mb: probe.available_mb,
    status: probe.status,
    suite: summaryLine || null,
    evidence_candidates: evidenceSummary.candidates_total,
    queue_50: queue50.status
  }, null, 2));

  if (suite.code !== 0) process.exitCode = suite.code;
}

await main();
