#!/usr/bin/env bash
# scripts/phase100_retry_tick.sh — one bounded slice of the Phase 100
# alternative-terms pass (only the hint queries, each still carrying the exact
# part number). Same ledger, same store route, same stop-on-429 behaviour.
set -u
cd "$(dirname "$0")/.." || exit 1

END=$((SECONDS + ${PHASE100_TICK_SECONDS:-245}))
first_incomplete() {
  node -e "
const fs=require('fs');
for (const n of [0,1,2,3,4,5,6,7,8,9]) {
  const id='retry_'+String(n).padStart(2,'0');
  const f='./output/phase100/batches/'+id+'_progress.json';
  let done=false;
  try { done = JSON.parse(fs.readFileSync(f,'utf8')).complete === true; } catch {}
  if (!done) { console.log(id); break; }
}
"
}

while [ "$SECONDS" -lt "$END" ]; do
  BATCH=$(first_incomplete)
  if [ -z "$BATCH" ]; then echo "ALL_RETRY_BATCHES_COMPLETE"; break; fi
  if [ ! -f "output/phase100/batches/$BATCH.json" ]; then echo "NO_RETRY_BATCH $BATCH"; break; fi
  LEFT=$((END - SECONDS))
  BUDGET_MS=$(( (LEFT > 70 ? LEFT - 20 : LEFT) * 1000 ))
  echo "RETRY_TICK $BATCH budget=${BUDGET_MS}ms $(date -u +%H:%M:%S)"
  EBAY_ENABLED=true node scripts/phase100_ebay_activation.mjs \
    --input "output/phase100/batches/$BATCH.json" --batch-id "$BATCH" --hints --live \
    --time-budget-ms "$BUDGET_MS" >> output/phase100/run.log 2>&1
  code=$?
  if [ "$code" -eq 3 ]; then
    echo "API_STOP $BATCH (quota/429) $(date -u +%H:%M:%S)"
    sleep 30
  fi
done

node -e "
const fs=require('fs');let t=0,a=0,c=0;const per=[];
for(let n=0;n<10;n++){const id='retry_'+String(n).padStart(2,'0');try{const p=JSON.parse(fs.readFileSync('./output/phase100/batches/'+id+'_progress.json'));t+=p.processed_parts.length;a+=(p.accepted_offers||[]).length;if(p.complete)c++;per.push(id+':'+p.processed_parts.length+(p.complete?'C':''))}catch(e){}}
console.log('RETRY_STATE processed='+t+' accepted_offers='+a+' complete_batches='+c+' | '+per.join(' '));
"
