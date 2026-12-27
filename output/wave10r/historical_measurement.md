# Wave 10R §4 — historical matching measurement (read only)

Generated: 2026-12-27T09:01:41.533Z
Current evaluation time: 2026-12-27T09:00:00.000Z
Archive rows: 9023 (deduped on part|marketplace|asin)

## Current software on the same archive

| Status | Rows |
| --- | ---: |
| ALREADY_ACTIVE | 2644 |
| NEEDS_EVIDENCE | 4223 |
| READY_FOR_ACTIVATION | 2100 |
| REJECTED | 56 |
| READY unique parts | 1002 |
| READY amazon.de / amazon.nl | 2100 / 0 |

## Per restored rule — current READY rows the old restriction blocked

| Restored rule | READY rows |
| --- | ---: |
| Part number only in description/bullets/specs/OEM ref (old TITLE_MISSING_PART_NUMBER_BODY_MENTIONS_PART) | 290 |
| Route B without independent ASIN relation (old universal ASIN relation) | 2100 |
| Aftermarket/no observed manufacturer MPN (old universal MPN) | 2099 |
| Observed STIHL reference only, no observed manufacturer MPN | 2099 |
| Honest UNVERIFIED_AFTERMARKET classification | 1932 |
| Multiple title part numbers allowed via supersession/compat ref | 127 |
| Multiple listing part numbers allowed via supersession/compat ref | 287 |
| Official kit/multipack canonical part no longer blocked for packaging | 7 |

Explicit delivery refusal: 101 archive rows carry refusal text; 67 rows that previously passed the positive flag are now correctly blocked (NEEDS_EVIDENCE).
Already ACTIVE offers excluded from READY: 2644.

## Historical reproduction (same archive evidence)

| Set | Recorded baseline | At reference date | At current date | Separation |
| --- | --- | --- | --- | --- |
| Phase 116 READY (275 rows / 249 parts / 99 activations recorded) | 2026-12-14T22:22:17.047Z | READY 86, ALREADY_ACTIVE 169, NEEDS_EVIDENCE 20, REJECTED 0 | READY 86, ALREADY_ACTIVE 169, NEEDS_EVIDENCE 20 | 169 already active; 14 refusal-blocked; 0 rejected |
| Phase 121A Route B (318 rows / 288 parts, all amazon.de) | 2026-12-17T00:00:00.000Z | READY 104, ALREADY_ACTIVE 197, NEEDS_EVIDENCE 17, REJECTED 0 | READY 104, ALREADY_ACTIVE 197, NEEDS_EVIDENCE 17 | 197 already active; 15 refusal-blocked; 0 rejected |

Evidence aging shift between reference date and current date: 0 rows.
Current-regression rejections of historical READY rows: 0.

## German 10115 ledger merge

Fresh deliverable ASINs in archived DE ledgers: 1685; non-active READY rows after ACTIVE exclusion: 2 across 2 parts (41341200653, 41374001350).

## Top NEEDS_EVIDENCE reasons (current archive)

- `EXISTING_ACTIVE_OFFER_KEPT`: 2644
- `NL_DESTINATION_NOT_EVIDENCED`: 2309
- `PACKAGE_QUANTITY_MISMATCH`: 616
- `MISSING_DE_OR_NL_DELIVERY_PROOF`: 334
- `NO_DELIVERY_FACT`: 292
- `AMBIGUOUS_KIT_OR_ASSEMBLY`: 285
- `AMBIGUOUS_MULTIPLE_PART_NUMBERS`: 153
- `NO_DE_OR_NL_DELIVERY_FACT`: 146
- `DESTINATION_NOT_EVIDENCED`: 56
- `PRODUCT_TYPE_MISMATCH_COMPLETE_MACHINE`: 45
- `TITLE_MISSING_PART_NUMBER`: 32
- `PROVEN_MISMATCH_DIFFERENT_PART_NUMBER`: 9
- `TITLE_NAMES_41374001300`: 2
- `PACKAGING_CLASSIFICATION_CONTRADICTION`: 2
- `TITLE_NAMES_00003500504`: 1
