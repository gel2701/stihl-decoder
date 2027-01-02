#!/usr/bin/env python3
"""Local neural translation helper for STIHLDecoder Video Studio.

Uses Helsinki-NLP OPUS-MT (Marian) models, released under
Apache-2.0 OR CC-BY-4.0, so commercial use is allowed. The model files live in
the local Studio data folder (never in Git).

Usage:
  python local_translate.py --model-dir <dir> --source en --target nl
Reads a JSON array of strings on stdin and writes a JSON array of translated
strings to stdout. Errors go to stderr with a non-zero exit code.
"""
import argparse
import json
import os
import sys
import time


def fail(message, code=2):
    sys.stderr.write(f"{message}\n")
    sys.exit(code)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--model-dir', required=True)
    parser.add_argument('--source', required=True)
    parser.add_argument('--target', required=True)
    parser.add_argument('--threads', type=int, default=0)
    parser.add_argument('--batch-size', type=int, default=8)
    parser.add_argument('--max-new-tokens', type=int, default=512)
    parser.add_argument('--beams', type=int, default=4)
    args = parser.parse_args()

    if not os.path.isdir(args.model_dir):
        fail(f"Model map niet gevonden: {args.model_dir}. Installeer het model met: node video-studio/scripts/prepare-translation-models.mjs")
    try:
        raw = sys.stdin.read()
        texts = json.loads(raw or '[]')
    except Exception as exc:  # noqa: BLE001
        fail(f"Ongeldige JSON op stdin: {exc}")
    if not isinstance(texts, list):
        fail("Verwacht een JSON-array met teksten op stdin.")

    if not texts:
        sys.stdout.write('[]')
        return

    try:
        import torch
        from transformers import AutoTokenizer, AutoModelForSeq2SeqLM
    except Exception as exc:  # noqa: BLE001
        fail(f"Python-vertaalomgeving onvolledig: {exc}. Installeer torch, transformers, sentencepiece en sacremoses.")

    started = time.time()
    threads = args.threads or min(4, os.cpu_count() or 4)
    try:
        torch.set_num_threads(max(1, threads))
    except Exception:  # noqa: BLE001
        pass

    try:
        tokenizer = AutoTokenizer.from_pretrained(args.model_dir, local_files_only=True)
        model = AutoModelForSeq2SeqLM.from_pretrained(args.model_dir, local_files_only=True)
        model.eval()
    except Exception as exc:  # noqa: BLE001
        fail(f"Model laden mislukt ({args.model_dir}): {exc}")

    results = []
    batch_size = max(1, args.batch_size)
    try:
        with torch.inference_mode():
            for start in range(0, len(texts), batch_size):
                batch = [str(t or '').strip() for t in texts[start:start + batch_size]]
                encoded = tokenizer(
                    batch,
                    return_tensors='pt',
                    padding=True,
                    truncation=True,
                    max_length=512,
                )
                generated = model.generate(
                    **encoded,
                    num_beams=max(1, args.beams),
                    max_new_tokens=args.max_new_tokens,
                    early_stopping=True,
                )
                decoded = tokenizer.batch_decode(generated, skip_special_tokens=True)
                results.extend([str(d or '').strip() for d in decoded])
    except Exception as exc:  # noqa: BLE001
        fail(f"Vertaling mislukt: {exc}")

    sys.stderr.write(
        f"local_translate {args.source}->{args.target}: {len(texts)} teksten in {time.time() - started:.1f}s\n"
    )
    sys.stdout.write(json.dumps(results, ensure_ascii=False))


if __name__ == '__main__':
    main()
