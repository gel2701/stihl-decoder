#!/usr/bin/env node
/**
 * Prepares and checks the local Video Studio tools:
 *  - downloads the OCR language files (eng, nld, deu) into <dataDir>/cache/tessdata
 *  - reports the detected FFmpeg, Whisper and local TTS engines.
 *
 * Run from the repository root after npm ci:
 *   node video-studio/scripts/prepare-assets.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { getDataDir, dataPath, ensureDir } from '../lib/paths.mjs';
import { detectTools } from '../lib/media.mjs';
import { detectTtsInfo } from '../lib/voice.mjs';
import { loadSettings } from '../lib/settings.mjs';

async function warmOcr(settings) {
  let tesseract;
  try {
    tesseract = await import('tesseract.js');
  } catch {
    return { ok: false, message: 'tesseract.js is niet geïnstalleerd. Voer eerst npm ci uit.' };
  }
  const languages = (settings.ocrLanguages?.length ? settings.ocrLanguages : ['eng', 'nld', 'deu']).join('+');
  const tessdata = ensureDir('cache', 'tessdata');
  let worker;
  try {
    worker = await tesseract.createWorker(languages, 1, {
      cachePath: tessdata,
      logger: () => {},
      errorHandler: () => {}
    });
    await worker.terminate();
    const files = fs.readdirSync(tessdata).filter((name) => name.endsWith('.traineddata'));
    return { ok: files.length >= 3, message: `OCR-taalbestanden aanwezig: ${files.join(', ') || 'geen'}` };
  } catch (error) {
    try { await worker?.terminate(); } catch { /* ignore */ }
    return { ok: false, message: `OCR-voorbereiding mislukt: ${error.message}` };
  }
}

const settings = loadSettings();
const ocr = process.argv.includes('--skip-ocr')
  ? { ok: true, message: 'OCR-voorbereiding overgeslagen.' }
  : await warmOcr(settings);
const tools = await detectTools({ force: true });
const tts = await detectTtsInfo(settings);

console.log(`Datamap: ${getDataDir()}`);
console.log(`FFmpeg: ${tools.ffmpeg ? `${tools.ffmpeg_version} (${tools.ffmpeg})` : 'NIET GEVONDEN'}`);
console.log(`FFprobe: ${tools.ffprobe ? 'gevonden' : 'NIET GEVONDEN'}`);
console.log(`Encoder: ${tools.selected_encoder || 'geen'} (hardware: ${Object.entries(tools.hardware || {}).filter(([, v]) => v).map(([k]) => k).join(', ') || 'geen'})`);
console.log(`Whisper: ${settings.whisperBinary || 'niet ingesteld'} / model: ${settings.whisperModel || (fs.existsSync(dataPath('models')) ? (fs.readdirSync(dataPath('models')).find((n) => /^ggml-.*\.bin$/i.test(n)) || 'geen') : 'geen')}`);
console.log(`Piper: ${tts.piper.available ? tts.piper.binary : 'niet gevonden'} · stemmen NL/DE/EN: ${['nl', 'de', 'en'].map((l) => (tts.piper.voices[l] ? path.basename(tts.piper.voices[l]) : '—')).join(' / ')}`);
console.log(`Windows-stemmen: ${tts.windows_sapi.available ? `${tts.windows_sapi.voices.length} gevonden` : 'niet beschikbaar (geen Windows)'}`);
console.log(`OCR: ${ocr.ok ? 'OK' : 'FOUT'} — ${ocr.message}`);

if (!tools.ffmpeg || !tools.ffprobe || !ocr.ok) process.exitCode = 1;
