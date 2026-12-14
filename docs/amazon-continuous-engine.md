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

## Scheduler counter (phase 113D)

`totals.cycles` counts every finished cycle. The engine calls
`recordCycleCompletion()` exactly once after it holds the lock and has written
its checkpoint:

- a cycle that processes a candidate and a cycle without a runnable candidate
  both count once;
- a rejected lock attempt by a second worker is not a cycle and never counts;
- the counter is saved with the checkpoint, so a restart continues the sequence.

The older counters keep their meaning: `processed` counts evaluated candidates
and `daily.processed` counts the same per UTC day.

## Public coverage includes the overlay (phase 114)

`/api/database-monitor/coverage.json`, `/api/database-monitor/buyable-parts.json`
and the growth view use one shared function: `collectAmazonActiveOfferSet()` in
`src/affiliate/AmazonActiveOfferSet.js`. It merges the committed registry with
the persistent overlay, deduplicates on `(part_number, marketplace, asin)`, and
re-checks every overlay record with Two-Gate before it can count as ACTIVE. A
record that fails is reported as `overlay_rejected`, never as ACTIVE.

## SiteStripe batch import (phase 114)

```bash
curl -s -X POST \
  -H "x-admin-key: $ADMIN_AUDIT_KEY" -H 'Content-Type: application/json' \
  -d '{"links":[{"part_number":"11230302016","url":"https://www.amazon.nl/dp/B001OK9XF8?tag=srihldecoder2-21"}]}' \
  'https://www.stihldecoder.nl/intern/amazon-continuous?action=import-sitestripe'
```

Rules: at most 500 rows per batch, admin key required, marketplace and PartnerNet
tag checked, ASIN extracted from `/dp/` or `/gp/product/`, duplicates against the
ACTIVE set and the pending store skipped, and every accepted row stored as
`ASIN_IDENTITY_UNVERIFIED` / `NEEDS_EVIDENCE`. A link never verifies an ASIN by
itself. Accepted rows are written to the persistent store
`amazon_sitestripe_candidates.json` (source A) and added to the continuous queue
immediately.

## Growth view (phase 114)

`GET /intern/amazon-continuous` returns a `growth` block: ACTIVE per marketplace,
total ACTIVE, unique parts with a direct link, new ACTIVE today and over seven
days, new ASIN intake, new technical matches, `NEEDS_EVIDENCE` count, source
availability, the last successful discovery, the last automatic cycle, and the
deviation between the files, the runtime gate and the public endpoints.

## Owner-released activation batch (phase 113D)

Automatic activation stays behind `AMAZON_CONTINUOUS_ACTIVATION_ENABLED`. Besides
that automatic switch there is one explicit, bounded release:

```bash
curl -s -X POST \
  -H "x-admin-key: $ADMIN_AUDIT_KEY" \
  'https://www.stihldecoder.nl/intern/amazon-continuous?action=activate-released&approval=PHASE113D-OWNER-RELEASE-2026-12-14'
```

The candidate list, the batch bound and the approval id come from
`data/affiliate/amazon_owner_release_113d.json` (`AMAZON_OWNER_RELEASE_PATH`
overrides the path). Rules:

- the batch is capped at 15 candidates and the id in the request must equal the
  document id;
- the kill switch from the environment or the queue stops the batch;
- every candidate is evaluated again on the current evidence and registry, so
  Two-Gate, GTIN, HistoricalMismatches, the marketplace tag and the duplicate
  check all still apply;
- only the runtime overlay is written; the committed baseline is never changed;
- a second run finds the offers ACTIVE and activates nothing twice.

`&dry_run=true` evaluates the batch and writes nothing.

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

## Archive completeness (phase 115)

Source B reads the archive phases in `ARCHIVE_PHASES`
(`src/affiliate/AmazonContinuousSources.js`). Phase 115 added `phase112_wave6`
and `phase113_wave7`: both files were on disk but no cycle ever read them.
`tests/phase114_amazon_discovery_feed.test.js` now fails when an archive in
`output/` is not registered, so a new archive cannot be skipped silently.

Measured effect on the current data: those two archives contain 413 product
checks but no candidate that passes the "exactly one canonical part number"
rule, so the engine reads them and adds nothing. The fix removes the blind spot;
it does not invent candidates.

## Acquisition measurement (phase 115)

```bash
# Optional: give the probe the live buyable snapshot so first-link candidates are marked.
curl -s https://www.stihldecoder.nl/api/database-monitor/buyable-parts.json -o /tmp/buyable.json

PHASE115_BUYABLE_SNAPSHOT=/tmp/buyable.json node scripts/phase115_acquisition_report.mjs
```

The probe reads every source reader, evaluates every archive candidate that is
not already an ACTIVE offer against the current registry and gates, and writes
`output/phase115/phase115_acquisition.json`. It never writes the queue, the
registry or the overlay and makes no network call. `--release-out=<file>`
writes the bounded owner release described below.

## Owner release 115A (phase 115)

`data/affiliate/amazon_owner_release_115a.json` holds 15 measured archive
combinations that pass every current gate but are not ACTIVE. The selection
rule is fixed in the probe script: the candidate that gives its part the first
buy option anywhere, the candidate that gives its part the first direct Amazon
link, then one candidate per part ordered by the fewest existing ACTIVE offers
(DE before NL). A title that names a quantity or a set is skipped, because the
buyer would not receive the single part.

```bash
curl -s -X POST \
  -H "x-admin-key: $ADMIN_AUDIT_KEY" \
  'https://www.stihldecoder.nl/intern/amazon-continuous?action=activate-released&release=115a&approval=PHASE115-OWNER-RELEASE-2026-12-14'
```

`release=<name>` selects `data/affiliate/amazon_owner_release_<name>.json`. The
name must match `[a-z0-9][a-z0-9_-]{0,30}`; without it the 113D document stays
the default. The selector grants nothing by itself: the approval id in the
request must still equal the id inside the selected document, and
`AMAZON_OWNER_RELEASE_PATH` still overrides both.

Same rules as phase 113D: every candidate is re-evaluated, the batch is capped
at 15, the kill switch stops it, and only the runtime overlay is written.

## Owner releases 115B (phase 115B)

`scripts/phase115b_release_plan.mjs` turns the rest of the measured stock into
bounded owner releases of at most 15 candidates, each with its own approval id
(`PHASE115B-OWNER-RELEASE-2026-12-14-B1` …). The documents are written only for
candidates that pass every current gate. The planner withdraws a `115b*`
document that no longer holds a passing candidate, so no dead release stays in
the repository.

It reads the Phase 115 measurement, every committed release document, the
evidence archive and a snapshot of the live buyable parts. Priority comes from
that snapshot: `A` = the part has no buy option at all, `B` = eBay only,
`C1` = the part has an Amazon link on the other marketplace only, `C2` = the
part already has this marketplace. OEM before aftermarket, NL before DE.

For a part-ASIN-marketplace key the planner uses the recorded archive check with
the most complete delivery and brand proof.

**Measured outcome on 14 December 2026: no document was written.** Wave 10C
merged the same day and activates only on `independent_evidence_scope =
ASIN_PART_RELATION`. The source ledger (`data/sources/ghs_stihl_source_ledger.json`,
16,522 records) names no ASIN, so every archive candidate gets `PART_ONLY`. All
79 remaining combinations therefore fail closed with
`INDEPENDENT_EVIDENCE_SCOPE_UNKNOWN` or an earlier missing fact. The planner now
reports the scope counts in `output/phase115b/phase115b_plan.json` under
`evidence_policy`, so the wall is visible instead of appearing as a silent empty
release. New ASIN-level evidence is the only way through; nothing in the release
path was loosened.

```bash
curl -s https://www.stihldecoder.nl/api/database-monitor/buyable-parts.json -o output/phase115b/production_buyable_parts.json
node scripts/phase115b_release_plan.mjs
node scripts/phase115b_evidence_gaps.mjs

# Per release: dry run first, then the real activation.
curl -s -X POST -H "x-admin-key: $ADMIN_AUDIT_KEY" \
  'https://www.stihldecoder.nl/intern/amazon-continuous?action=activate-released&release=115b1&approval=PHASE115B-OWNER-RELEASE-2026-12-14-B1&dry_run=true'
```

`scripts/phase115b_evidence_gaps.mjs` measures how many keys hold a later check
with a delivery or brand fact, and how many of those turn a blocked combination
into a ready one. Both scripts read only.

## Practical matching policy: Route A, Route B, Route C (phase 116)

Phase 116 restored the owner-approved practical matching policy. The Wave 10C
rule — an activation required an independent source with
`independent_evidence_scope = ASIN_PART_RELATION` — made an independent ASIN
document a universal condition. No source in the repository names an ASIN, so
that rule blocked every archive candidate, including the 184 that Wave 10C
measured as otherwise complete and the 79 remaining Phase 115B combinations.

`src/affiliate/AmazonMatchingPolicy.js` is now the single definition of the
policy. `evaluateAmazonCandidate()`, `TwoGateVerifier`,
`VerifiedOfferRegistry` and `AmazonOverlayEvidencePolicy` all use it. There is
no second engine.

| Route | Classification | What proves the ASIN-bound product |
| --- | --- | --- |
| A | `INDEPENDENT_ASIN_VERIFIED` | A dated independent source names this ASIN, the brand/manufacturer and the MPN or equivalent part number for the physical product. |
| B | `AMAZON_LISTING_COMPATIBLE` | The dated capture of the Amazon listing itself names the exact canonical part number and a physical product type. No external ASIN document is required. |
| C | `NEEDS_EVIDENCE` | Missing or undated evidence, unknown product type, unreadable title, generic model mention only, unclear kit or multipack, unverifiable brand, underivable ASIN identity, missing shipping proof or contradictory evidence. |

`REJECTED` stays reserved for provable errors: a different part number in the
listing, a complete machine, a technical or historical conflict.

Route B is not a relaxation of the product checks. It requires all of:

1. the ASIN comes from a checkable `https://www.amazon.nl/dp/<ASIN>` or
   `https://www.amazon.de/dp/<ASIN>` listing;
2. the stored product text belongs to that ASIN and the observation date is
   recorded (`listing_observed_at`, from the archive `checked_at`);
3. the exact canonical STIHL part number is named;
4. the physical product type is named (a brand, a model code and a part number
   alone do not count);
5. brand and manufacturer are classified;
6. OEM and aftermarket stay distinct;
7. no known contradiction exists (`HistoricalMismatches`, a second part number,
   conflicting GTIN, bore conflict);
8. a kit, multipack or assembly is recognised as such and is not activated as a
   single part;
9. the source and the observation date are stored on the offer;
10. the marketplace, delivery and affiliate-tag conditions still hold.

Everything from before stays in force: Gate 1, Gate 2, the canonical catalogue,
delivery evidence per country, the per-marketplace tag, the kill switches, the
15-candidate release cap and the runtime overlay. Every activation stores
`evidence_route`, `evidence_route_label`, `listing_url`, `listing_observed_at`,
`matching_policy_version` and `rules_version` in `evidence_provenance`. A missing
date is never replaced by today's date, and an offer from an older rules version
is re-evaluated before it can activate.

### Phase 116 measurement

```bash
curl -s https://www.stihldecoder.nl/api/database-monitor/coverage.json -o output/phase116/coverage_before.json
curl -s https://www.stihldecoder.nl/api/database-monitor/buyable-parts.json -o output/phase116/buyable_parts_before.json
node scripts/phase116_practical_matching_measurement.mjs   # read only
node scripts/phase116_release_plan.mjs --write             # writes 116a1..116aN
```

Measured on 14 December 2026 over the 9.023 archive combinations: 275 became
`READY_FOR_ACTIVATION`, all through Route B (0 through Route A, because no
source names an ASIN), including exactly the 184 that Wave 10C measured as
waiting only on the ASIN relation. `REJECTED` stayed at 114.

The overlay review now accepts a Route B offer: the recorded listing capture and
the recorded Dutch destination replace the missing external ASIN document. The
`AMAZON_OVERLAY_EVIDENCE_ENFORCEMENT` switch still defaults to off, so a deploy
never removes a live link by itself.
