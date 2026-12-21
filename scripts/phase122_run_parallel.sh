#!/bin/bash
set -u
cd /workspace/chats/d50de1e06504f788336a840e
mkdir -p output/phase122/parallel
for b in $(seq 5 20); do
  id=$(printf '%02d' "$b")
  if [ ! -f "output/phase122/batches/batch_${id}.json" ]; then
    cp data/affiliate/ebay_evidence_registry.json "output/phase122/parallel/evidence_${b}.json"
  fi
done
for group in "5 6 7 8" "9 10 11 12" "13 14 15 16" "17 18 19 20"; do
  echo "=== GROUP $group $(date -u +%H:%M:%S) ==="
  pids=()
  for b in $group; do
    id=$(printf '%02d' "$b")
    if [ -f "output/phase122/batches/batch_${id}.json" ]; then
      echo "batch $b already complete"
      continue
    fi
    EBAY_ENABLED=true node scripts/phase122_ebay_acquisition.mjs --batch "$b" \
      --run-store "output/phase122/parallel/run_store_${b}.json" \
      --evidence-path "output/phase122/parallel/evidence_${b}.json" \
      > "output/phase122/parallel/batch_${b}.log" 2>&1 &
    pids+=("$!")
  done
  for pid in "${pids[@]}"; do wait "$pid"; done
  echo "=== GROUP DONE $group $(date -u +%H:%M:%S) ==="
done
echo "=== ALL DONE $(date -u +%H:%M:%S) ==="
