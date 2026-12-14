/**
 * src/knowledge/KnowledgeBankPath.js
 *
 * Wave 8I — resolution of the shared STIHL knowledge bank.
 *
 * The fifteen archives that earlier waves reported as "missing" live on the
 * owner's workstation (`C:\Users\GelliusSnippe\.agents`). A cloud worker cannot
 * see that disk, so this module must never call them missing. It reports one of
 * three states:
 *
 *   READY             the configured bank directory is readable;
 *   NOT_BUILT         a native, readable path was configured but the bank
 *                     directory does not exist yet (run the build command);
 *   ACCESS_UNAVAILABLE the runtime cannot reach the configured location at all
 *                     (Windows path on Linux, missing mount, permission denied).
 *
 * `ACCESS_UNAVAILABLE` is an environment problem, not proof that a file does
 * not exist. Callers may only fall back to repository evidence in that case
 * and must not record the archives as absent from the owner's workstation.
 */

import fs from 'node:fs';
import path from 'node:path';

export const KNOWLEDGE_BANK_ENV = 'STIHL_KNOWLEDGE_BANK_PATH';
export const WINDOWS_AGENT_ROOT = 'C:\\Users\\GelliusSnippe\\.agents';
export const WINDOWS_BANK_ROOT = `${WINDOWS_AGENT_ROOT}\\stihl-knowledge-bank`;
export const MANIFEST_FILE = 'manifest.json';
export const EVIDENCE_FILE = path.join('extracted-evidence', 'part_evidence.jsonl');

export const BANK_LAYOUT = Object.freeze({
  databases: 'databases',
  archives: 'archives',
  knowledge_graphs: 'knowledge-graphs',
  reports: 'reports',
  extracted_evidence: 'extracted-evidence'
});

/** The fifteen archives named by the owner, in the order of the brief. */
export const REQUESTED_KNOWLEDGE_FILES = Object.freeze([
  'stihl_archive_documentation.db',
  'stihl_local_library.db',
  'stihl_manuel_service_documentation.db',
  'stihl_opeforum_documentation.db',
  'stihl_scribd_documentation.db',
  'stihl_parts_knowledge_graph.json',
  'stihlusa_knowledge_graph.json',
  'stihl_archive_official_documentation.zip',
  'stihl_archive_official_documentation_v2.zip',
  'stihl_gardenhirespares_chainsaws_archive.zip',
  'stihl_gardenhirespares_semantic_archive.zip',
  'stihl_models_documentation_archive.zip',
  'stihl_models_full_documentation_archive.zip',
  'stihl_scribd_official_documents_archive.zip',
  'stihlusa_semantic_archive.zip'
]);

export const RECOVERY_REPORT_FILE = 'STIHL_EXISTING_ARCHIVES_RECOVERY_REPORT.md';

export function knowledgeFileCategory(fileName) {
  const name = String(fileName || '').toLowerCase();
  if (name.endsWith('.db')) return BANK_LAYOUT.databases;
  if (name.endsWith('.json')) return BANK_LAYOUT.knowledge_graphs;
  if (name.endsWith('.zip')) return BANK_LAYOUT.archives;
  if (name.endsWith('.md')) return BANK_LAYOUT.reports;
  return BANK_LAYOUT.reports;
}

export function isWindowsStylePath(value) {
  return /^[a-zA-Z]:[\\/]/.test(String(value || ''));
}

/** Maps `C:\Users\x` to `/mnt/c/Users/x` for WSL runtimes. */
export function wslCandidate(windowsPath) {
  if (!isWindowsStylePath(windowsPath)) return null;
  const rest = String(windowsPath).slice(2).replace(/\\/g, '/');
  return `/mnt/${String(windowsPath)[0].toLowerCase()}${rest}`;
}

export function defaultKnowledgeBankPath(env = process.env) {
  const configured = typeof env[KNOWLEDGE_BANK_ENV] === 'string' ? env[KNOWLEDGE_BANK_ENV].trim() : '';
  return configured || (process.platform === 'win32' ? WINDOWS_BANK_ROOT : WINDOWS_BANK_ROOT);
}

function readableDirectory(dir, fsImpl) {
  try {
    const stat = fsImpl.statSync(dir);
    if (!stat.isDirectory()) return { ok: false, reason: 'NOT_A_DIRECTORY' };
    fsImpl.readdirSync(dir);
    return { ok: true };
  } catch (error) {
    return { ok: false, code: String(error?.code || ''), reason: 'UNREADABLE' };
  }
}

/**
 * @param {Object} [options]
 * @param {Object} [options.env]
 * @param {string} [options.platform]
 * @param {boolean} [options.hasWindowsFilesystem] true inside WSL or on Windows
 * @param {Object} [options.fsImpl]
 * @returns {Object} access report
 */
export function resolveKnowledgeBank({
  env = process.env,
  platform = process.platform,
  hasWindowsFilesystem = platform === 'win32',
  fsImpl = fs
} = {}) {
  const configured = typeof env[KNOWLEDGE_BANK_ENV] === 'string' ? env[KNOWLEDGE_BANK_ENV].trim() : '';
  const configuredPath = configured || WINDOWS_BANK_ROOT;
  const source = configured ? 'ENV' : 'DEFAULT_WORKSTATION_PATH';
  const base = {
    env_var: KNOWLEDGE_BANK_ENV,
    configured: Boolean(configured),
    source,
    platform,
    configured_path: configuredPath,
    bank_layout: { ...BANK_LAYOUT },
    requested_files: [...REQUESTED_KNOWLEDGE_FILES]
  };

  const windowsPath = isWindowsStylePath(configuredPath);
  const linuxCloudCandidates = (!configured && platform !== 'win32' && !hasWindowsFilesystem)
    ? [
        env.RUNNER_TEMP ? path.posix.join(env.RUNNER_TEMP, 'stihl-knowledge-bank') : null,
        env.HOME ? path.posix.join(env.HOME, '.agents', 'stihl-knowledge-bank') : null,
        '/var/data/stihl-knowledge-bank'
      ].filter(Boolean)
    : [];
  const candidates = windowsPath && !hasWindowsFilesystem
    ? [...linuxCloudCandidates, wslCandidate(configuredPath)].filter(Boolean)
    : [configuredPath];

  for (const candidate of candidates) {
    const read = readableDirectory(candidate, fsImpl);
    if (read.ok) {
      return {
        ...base,
        source: (!configured && linuxCloudCandidates.includes(candidate)) ? 'LINUX_CLOUD_OR_CACHE' : base.source,
        status: 'READY',
        path: candidate,
        resolved_from: configuredPath,
        reason: null
      };
    }
    if (read.code === 'EACCES' || read.code === 'EPERM') {
      return {
        ...base,
        status: 'ACCESS_UNAVAILABLE',
        path: candidate,
        reason: 'PERMISSION_DENIED',
        detail: read.code,
        required_location: WINDOWS_BANK_ROOT,
        message:
          'The configured knowledge bank exists but this runtime may not read it. Fix the mount or permissions; do not report the archives as missing.'
      };
    }
    if (read.reason === 'NOT_A_DIRECTORY') {
      return {
        ...base,
        status: 'ACCESS_UNAVAILABLE',
        path: candidate,
        reason: 'NOT_A_DIRECTORY',
        required_location: WINDOWS_BANK_ROOT,
        message: 'The configured path is a file, not a directory.'
      };
    }
  }

  if (windowsPath && !hasWindowsFilesystem) {
    return {
      ...base,
      status: 'ACCESS_UNAVAILABLE',
      path: configuredPath,
      reason: 'WINDOWS_PATH_NOT_MOUNTED',
      required_location: WINDOWS_BANK_ROOT,
      cloud_repository: 'gel2701/stihl-knowledge-bank-derived',
      message:
        'This runtime has no access to the Windows filesystem. The archives are not missing; they are outside this environment or available via the private cloud derived bank.',
      remediation: [
        `On the workstation: node scripts/stihl_knowledge_bank.mjs build --source "${WINDOWS_AGENT_ROOT}"`,
        `On GitHub Actions / Linux agents: checkout private repository gel2701/stihl-knowledge-bank-derived using KNOWLEDGE_BANK_DEPLOY_KEY and set ${KNOWLEDGE_BANK_ENV} to the checkout path`,
        `Or expose the workstation bank and set ${KNOWLEDGE_BANK_ENV}=${WINDOWS_BANK_ROOT}`
      ]
    };
  }

  return {
    ...base,
    status: 'NOT_BUILT',
    path: configuredPath,
    reason: 'DIRECTORY_NOT_FOUND',
    required_location: WINDOWS_BANK_ROOT,
    message: 'The bank directory does not exist yet. Build it from the workstation archives.',
    remediation: [
      `node scripts/stihl_knowledge_bank.mjs build --source "${WINDOWS_AGENT_ROOT}"`
    ]
  };
}

/**
 * True only for READY. Every other status forbids a "knowledge bank absent"
 * claim in a report.
 */
export function isKnowledgeBankReady(report) {
  return report?.status === 'READY';
}

export function describeKnowledgeBankStatus(report) {
  if (!report) return 'UNKNOWN';
  if (report.status === 'READY') return `READY (${report.path})`;
  if (report.status === 'ACCESS_UNAVAILABLE') {
    return `ACCESS_UNAVAILABLE (${report.reason}) — required location: ${report.required_location}`;
  }
  return `${report.status} (${report.reason || 'unknown'}) — required location: ${report.required_location}`;
}
