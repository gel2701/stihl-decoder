#!/usr/bin/env node
/**
 * Installs the local OPUS-MT translation models used by the `local-ai`
 * translation provider. Models are Apache-2.0 OR CC-BY-4.0 (commercial use
 * allowed) and are stored in the Studio data folder, never in Git.
 *
 * Usage:
 *   node video-studio/scripts/prepare-translation-models.mjs [--pairs en-nl,en-de]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { dataPath, ensureDir } from '../lib/paths.mjs';
import { runProcess } from '../lib/util.mjs';

export const TRANSLATION_MODEL_REPOS = Object.freeze({
  'en-nl': 'Helsinki-NLP/opus-mt-en-nl',
  'en-de': 'Helsinki-NLP/opus-mt-en-de',
  'nl-en': 'Helsinki-NLP/opus-mt-nl-en',
  'de-en': 'Helsinki-NLP/opus-mt-de-en'
});

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));

export function modelInstalled(dir) {
  if (!fs.existsSync(dir)) return false;
  const config = path.join(dir, 'config.json');
  if (!fs.existsSync(config)) return false;
  return ['pytorch_model.bin', 'model.safetensors'].some((name) => {
    const file = path.join(dir, name);
    return fs.existsSync(file) && fs.statSync(file).size > 10_000_000;
  });
}

export async function installTranslationModel(pair, { python = process.env.LOCAL_AI_PYTHON || 'python' } = {}) {
  const repo = TRANSLATION_MODEL_REPOS[pair];
  if (!repo) throw new Error(`Onbekend vertaalmodel: ${pair}`);
  const dir = dataPath('models', 'translate', pair);
  ensureDir('models', 'translate', pair);
  if (modelInstalled(dir)) return { pair, repo, dir, reused: true };
  const started = Date.now();
  const res = await runProcess(python, [path.join(SCRIPT_DIR, 'download_translation_model.py'), '--repo', repo, '--out', dir], {
    allowFailure: true,
    timeoutMs: 30 * 60 * 1000,
    env: { PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' }
  });
  if (res.code !== 0) {
    throw new Error(`Downloaden van ${repo} mislukt: ${(res.stderr || res.stdout || '').slice(-400)}`);
  }
  if (!modelInstalled(dir)) throw new Error(`Model ${repo} is gedownload maar onvolledig in ${dir}.`);
  return { pair, repo, dir, reused: false, seconds: Math.round((Date.now() - started) / 100) / 10 };
}

async function main() {
  const args = process.argv.slice(2);
  let pairs = Object.keys(TRANSLATION_MODEL_REPOS);
  const idx = args.indexOf('--pairs');
  if (idx >= 0 && args[idx + 1]) pairs = args[idx + 1].split(',').map((p) => p.trim()).filter(Boolean);
  for (const pair of pairs) {
    const result = await installTranslationModel(pair);
    console.log(`${pair}: ${result.reused ? 'al aanwezig' : `geinstalleerd in ${result.seconds}s`} — ${result.dir}`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
