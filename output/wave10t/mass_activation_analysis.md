# Wave 10T — Amazon Mass Activation & German Delivery Recovery Analysis

Generated: 2026-12-27T12:36:46.312Z
Evaluation time: 2026-12-27T12:36:36.262Z
Policy: AMAZON_LOCAL_DELIVERY_FIRST (WAVE10T-LOCAL-MARKETPLACE-FIRST-2026-12-27)

## Baseline (live production at start)

Active offers total: 19380; Amazon active: 3788; Amazon unique parts: 2266; eBay active: null
Amazon marketplaces: {"amazon.nl":1638,"amazon.de":2150}; registry offers: 3579; overlay offers: 342
Buyable parts: 8463; NL: 7742; DE: 4803; both: 4082

## Archive re-evaluation (central engine, Amazon Local Delivery First)

Archive rows: 9023 (deduped on part|marketplace|asin)
Statuses: {"ALREADY_ACTIVE":2644,"READY_FOR_ACTIVATION":4794,"NEEDS_EVIDENCE":1530,"REJECTED":55}
READY rows: 4794; excluded prior owner releases: 338; excluded proven conflicts: 8; fresh READY rows: 4448 / 1287 parts
Closing: Wave 10S 2398 READY - 137 prior release - 5 conflict = 2256 fresh; Wave 10T re-evaluation delta: +2192

### Fresh READY by primary commercial category (ordered)

| Priority | Category | Description | Rows | Parts (one per part) |
| ---: | --- | --- | ---: | ---: |
| 1 | FIRST_BUY_LINK | FIRST_DIRECT_BUY_LINK_FOR_PART | 6 | 5 |
| 2 | FIRST_DE_BUY | FIRST_GERMAN_BUY_OPPORTUNITY | 327 | 123 |
| 3 | FIRST_NL_BUY | FIRST_DUTCH_BUY_OPPORTUNITY | 0 | 0 |
| 4 | FIRST_AMAZON_LINK | FIRST_AMAZON_BUY_LINK | 24 | 14 |
| 5 | PRIORITY_PART | MAINTENANCE_OR_GSC_PRIORITY_PART | 184 | 41 |
| 6 | EXTRA_OFFER | EXTRA_CORRECT_OFFER | 3907 | 1104 |

### Cross-cutting first-market impact (rows, not primary category)

First direct buy link: 6
First German buy opportunity: 333 rows / 128 parts
First Dutch buy opportunity: 6 rows / 5 parts
First Amazon link: 40 rows / 28 parts
Maintenance parts: 167 rows; GSC priority parts: 20 rows; priority parts total: 187 rows

## German delivery recovery

Ledger files: 8; rows read: 4446; valid ASINs: 1887; rejected rows: undefined
Wave 10S release reassessment: {"released_rows":163,"reevaluated":163,"statuses":{"READY_FOR_ACTIVATION":163},"amazon_de_rows":163,"amazon_de_delivery_basis":{"LOCAL_MARKETPLACE_DEFAULT":163},"amazon_de_with_actual_german_evidence":0,"amazon_de_with_local_default":163,"amazon_de_refused":0,"amazon_de_not_ready":0}

## Selection and bounded releases

Selected rows: 4448 / 1287 parts (all fresh READY rows); releases: 297 (max 15 per release), wave10t1 .. wave10t297
Selected by category: {"FIRST_BUY_LINK":6,"FIRST_DE_BUY":327,"FIRST_AMAZON_LINK":24,"PRIORITY_PART":184,"EXTRA_OFFER":3907}
Selected by marketplace: {"amazon.nl":2177,"amazon.de":2271}
Selected by delivery basis: {"LOCAL_MARKETPLACE_DEFAULT":4429,"ACTUAL_DELIVERY_EVIDENCE":19}

## Top READY need reasons (rows not READY)

- `EXISTING_ACTIVE_OFFER_KEPT`: 2644
- `PACKAGE_QUANTITY_MISMATCH`: 1063
- `AMBIGUOUS_KIT_OR_ASSEMBLY`: 280
- `AMBIGUOUS_MULTIPLE_PART_NUMBERS`: 153
- `PRODUCT_TYPE_MISMATCH_COMPLETE_MACHINE`: 44
- `TITLE_MISSING_PART_NUMBER`: 32
- `PROVEN_MISMATCH_DIFFERENT_PART_NUMBER`: 9
- `TITLE_NAMES_41374001300`: 2
- `PACKAGING_CLASSIFICATION_CONTRADICTION`: 2
- `TITLE_NAMES_00003500504`: 1
- `LISTING_PRODUCT_TYPE_NOT_NAMED`: 1
- `TITLE_NAMES_11411201141`: 1
- `SUSPICIOUS_SEQUENTIAL_GTIN`: 1
- `TITLE_NAMES_11434001234`: 1
- `TITLE_NAMES_96400031850`: 1
