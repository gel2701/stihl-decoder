#!/usr/bin/env python3
"""Download one Helsinki-NLP OPUS-MT translation model into a local folder.

Only the files needed for inference are fetched. Models are released under
Apache-2.0 OR CC-BY-4.0 (commercial use allowed) and stay outside Git.
"""
import argparse
import os
import sys


ALLOW_PATTERNS = [
    'config.json',
    'generation_config.json',
    'pytorch_model.bin',
    'model.safetensors',
    'source.spm',
    'target.spm',
    'vocab.json',
    'tokenizer_config.json',
    'special_tokens_map.json',
    'README.md',
    'LICENSE',
]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--repo', required=True)
    parser.add_argument('--out', required=True)
    args = parser.parse_args()
    os.makedirs(args.out, exist_ok=True)
    try:
        from huggingface_hub import snapshot_download
    except Exception as exc:  # noqa: BLE001
        sys.stderr.write(f"huggingface_hub ontbreekt: {exc}\n")
        sys.exit(2)
    snapshot_download(
        repo_id=args.repo,
        local_dir=args.out,
        allow_patterns=ALLOW_PATTERNS,
    )
    total = 0
    files = []
    for root, _dirs, names in os.walk(args.out):
        for name in names:
            full = os.path.join(root, name)
            size = os.path.getsize(full)
            total += size
            files.append((os.path.relpath(full, args.out), size))
    print(f"ok {args.repo} -> {args.out} ({total / 1_000_000:.1f} MB, {len(files)} bestanden)")


if __name__ == '__main__':
    main()
