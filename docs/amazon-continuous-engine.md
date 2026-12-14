# Amazon Continuous Engine (Phase 113)

One persistent queue, one candidate per cycle, the existing gates unchanged.

## Components

| File | Role |
| --- | --- |
| `src/affiliate/AmazonContinuousQueue.js` | Persistent queue, checkpoints, statuses, daily limit, retry/backoff, pause, kill switch, operator status |
| `src/affiliate/AmazonContinuousSources.js` | The five allowed input sources (A-E); local file readers only |
| `src/affiliate/AmazonContinuousEngine.js` | One cycle: pick, enrich, Two-Gate, activate, save checkpoint |
| `src/affiliate/AmazonSiteStripeCandidate.js` | Shared SiteStripe parser (also used by `scripts/amazon_sitestripe_intake.mjs`) |
| `scripts/phase113_amazon_continuous_worker.mjs` | CLI: run cycles, status, pause, resume, kill switch |
| `src/affiliate/VerifiedOfferRegistry.js` | Loads the committed registry plus the runtime ACTIVE overlay |

## Lifecycle statuses

`DISCOVERED` → `TECHNICAL_MATCH_ACCEPTED` → `NEEDS_EVIDENCE` / `READY_FOR_ACTIVATION` → `ACTIVE`.

Also: `ALREADY_ACTIVE`, `REJECTED`, `SOURCE_UNAVAILABLE`.

## Sources

| Source | Input | State without input |
| --- | --- | --- |
| A SiteStripe batch | `AMAZON_SITESTRIPE_BATCH_FILE`, or the persistent store written by `scripts/amazon_sitestripe_intake.mjs` | `SOURCE_UNAVAILABLE` |
| B Evidence archives | `output/*/product_checks_amazon_*.json` + GHS ledger | always available in the repo |
| C Creators API | `AMAZON_CREATORS_CLIENT_ID`, `AMAZON_CREATORS_CLIENT_SECRET` | `SOURCE_UNAVAILABLE` |
| D Supplier feed | `AMAZON_SUPPLIER_FEED_FILE` with `usage_rights` | `SOURCE_UNAVAILABLE` |
| E Existing product links | `AMAZON_EXISTING_LINKS_FILE` | `SOURCE_UNAVAILABLE` |

The engine never fetches Amazon pages. There is no live discovery source: new
ASINs enter only through A, D or E, or through a future authorised C.

## Production execution on Render

Render has one web service with a persistent disk on `/var/data`. The scheduler
runs inside that service, one candidate per interval, behind a file lock.

Environment variables (set in the Render dashboard; all optional):

| Variable | Effect |
| --- | --- |
| `AMAZON_CONTINUOUS_ENABLED=true` | Starts the in-process scheduler |
| `AMAZON_CONTINUOUS_INTERVAL_SECONDS=900` | Seconds between cycles (minimum 60) |
| `AMAZON_CONTINUOUS_ACTIVATION_ENABLED=true` | Allows automatic activation after every gate passes |
| `AMAZON_DIRECT_ASIN_ENABLED=false` | Blocks runtime activation regardless of the value above |
| `AMAZON_CONTINUOUS_KILL_SWITCH=true` | Stops every cycle immediately |
| `AMAZON_CONTINUOUS_QUEUE_PATH` | Override the persistent queue path |
| `AMAZON_CONTINUOUS_STATUS_PATH` | Override the operator status path |
| `AMAZON_ACTIVE_OVERLAY_PATH` | Override the runtime ACTIVE overlay path |
| `AMAZON_SITESTRIPE_BATCH_FILE` | Source A batch file |
| `AMAZON_SUPPLIER_FEED_FILE` | Source D feed file |
| `AMAZON_EXISTING_LINKS_FILE` | Source E link file |

Persistent files on the affiliate data directory:

- `amazon_continuous_queue.json` — queue and checkpoint
- `amazon_continuous_status.json` — operator overview
- `amazon_active_overlay.json` — ACTIVE offers proven by the engine
- `amazon_continuous.lock` — one worker at a time

The overlay is additive only. The committed
`data/affiliate/verified_amazon_registry.json` stays the baseline and is never
rewritten by the engine. Every overlay offer passes Two-Gate again on load.

## Operator commands

```bash
node scripts/phase113_amazon_continuous_worker.mjs --once
node scripts/phase113_amazon_continuous_worker.mjs --status
node scripts/phase113_amazon_continuous_worker.mjs --pause
node scripts/phase113_amazon_continuous_worker.mjs --resume
node scripts/phase113_amazon_continuous_worker.mjs --kill-on
node scripts/phase113_amazon_continuous_worker.mjs --kill-off
```

Protected overview: `GET /intern/amazon-continuous` with
`x-admin-key`, `Authorization: Bearer <key>` or `?key=<key>`. The key is
`INTERNAL_DASHBOARD_KEY`, `ADMIN_AUDIT_KEY` or `ADMIN_KEY`. Actions:
`POST /intern/amazon-continuous?action=pause|resume|kill-on|kill-off|run-once`.

## Review, preflight and pilot (phase 113A)

```bash
# Reproducible review of the archived candidates (ready list + rejected list)
node scripts/phase113a_review_candidates.mjs

# Production prerequisites: storage, write rights, lock, registry, overlay,
# admin key presence, scheduler flags, queue checkpoint
node scripts/phase113a_preflight.mjs
```

The review writes `output/phase113a/phase113a_candidate_review.json`,
`PHASE113A_READY_CANDIDATES.md` and `PHASE113A_REJECTED_REVIEW.md`. It never
writes the queue, the registry or the overlay.

Rejection policy: only a proven wrong part number or a complete machine stays
`REJECTED`. An ambiguous title (several part numbers), a kit or assembly and a
quantity contradiction return to `NEEDS_EVIDENCE` with a reason. They never
activate without new evidence.

## Activation inventory (phase 113B)

```bash
node scripts/phase113b_activation_inventory.mjs
```

This reads the READY list of phase 113A and re-checks only the production
conditions that can change: the committed registry, Two-Gate on the current
state, the affiliate tag and the built link, the stored delivery status and the
remaining blockers. It writes `output/phase113b/` and never touches the queue,
the registry or the overlay. Automatic activation stays off.

## Limits

- One candidate per cycle and one worker at a time.
- Daily processing limit (default 200, `--daily-limit` to override).
- Retries back off 15 min → 30 min → 1 h → 2 h, capped at 24 h.
- After 5 attempts without new evidence a candidate is parked until its
  evidence fingerprint changes.
