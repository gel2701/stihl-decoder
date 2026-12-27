# Wave 10R — Amazon Matching Regression Recovery & German Commercial Expansion Report

**Date:** 2026-12-27
**Branch:** `feat/wave10r-amazon-matching-recovery`
**Production Baseline:** `19,192` ACTIVE (`15,592` eBay / `3,600` Amazon), `8,459` unique buyable parts (`7,737` NL / `4,802` DE)

---

## 1. Owner Policy Clarification (Registered in `docs/AGENT_COORDINATION.md`)

Restored the practical **Compatibility First** & **Activation First** policy:
- An exact, credible mention of the STIHL part number in the Amazon **product title OR description OR product features/bullets OR technical specifications OR explicit OEM replacement references** is sufficient for product identification when the physical product type and compatibility match and no contradictory information exists.
- A separate observed manufacturer MPN, GTIN, or independent document naming the ASIN must **not** be imposed as a universal requirement.

---

## 2. Proven Regressions Fixed

1. **`src/affiliate/AmazonMatchingPolicy.js`**
   - Updated `titleMentionsPart()` to require complete 11-digit STIHL part-number boundaries (`(?<!\d)...(?!\d)`) instead of matching arbitrary digit-stripped substrings across word boundaries.
   - Expanded `listingEvidence()` via `collectListingFields()` to inspect `TITLE`, `DESCRIPTION`, `BULLETS`, `TECHNICAL_SPECS`, and `OEM_REFERENCE`, preserving `part_number_source`, `part_number_observed_text`, `product_type_source`, and `product_type_observed_text`.
   - Preserved these provenance fields in `routeFieldsForOffer()`.
2. **`src/affiliate/AmazonContinuousEngine.js`**
   - Removed the `TITLE_MISSING_PART_NUMBER_BODY_MENTIONS_PART` hard-block (`evaluateAmazonCandidate()` now accepts part numbers verified in `DESCRIPTION`, `BULLETS`, `TECHNICAL_SPECS`, or `OEM_REFERENCE`).
   - Allowed multiple part numbers when they represent proven supersessions (`PartCatalogResolver`) or explicit replacement/compatibility references (`COMPATIBILITY_REF_RE`).
   - Allowed official STIHL service kits and multipacks with their own exact canonical STIHL part number (`isOfficialKitOrMultipackPart()`) without blocking on packaging/set heuristics.
   - Classified unknown/store-only brands on valid Route B listings honestly as `UNVERIFIED_AFTERMARKET` (never `GENUINE_STIHL`), storing `observed_stihl_reference` separately from `manufacturer_part_number`.
3. **`src/affiliate/TwoGateVerifier.js`**
   - Updated Gate 2 MPN verification so Route B / `AMAZON_LISTING_COMPATIBLE` aftermarket offers with a valid `observed_stihl_reference` pass without requiring a separate manufacturer `mpn`.
4. **`scripts/wave10q_amazon_activation.mjs`**
   - Replaced the incomplete manual `classifyEvidenceRoute` + `TwoGateVerifier.verifyOffer` call with `evaluateAmazonCandidate()`, passing all stored source fields (`description`, `bullets`, `technical_specs`, `oem_references`, `listing_observed_at`) and deriving `exact_missing_evidence_step` strictly from actual evaluation outcomes.

---

## 3. Historical Measurement Recovery (`phase116_practical_matching_measurement.mjs`)

| Metric | Phase 116 Baseline | Wave 10R Recovered |
| --- | ---: | ---: |
| Archive candidates measured | — | `9,023` |
| `READY_FOR_ACTIVATION` (Route B, `amazon.de`) | `275` | `3,544` |
| Reopened from `PART_ONLY` | `184` (Wave 10C) | `1,929` |
| Ready unique parts | — | `1,558` |
| Ready with no buy option before (`FIRST_BUY_OPTION`) | `1` (row) | `17` (`10` unique parts) |
| Ready with no Amazon link before (`FIRST_AMAZON_LINK`) | `5` | `143` |
| Ready adding `amazon.de` coverage | `14` | `264` |
| `REJECTED` | — | `69` |
| `NEEDS_EVIDENCE` | — | `5,410` |

---

## 4. German Delivery (`10115`) & Bounded Owner Release

- **Live `amazon.de` probe (`https://www.amazon.de/dp/B00BD38190` via Cloud Browser):** returned **HTTP 503** (`"Tut uns Leid!"`), recorded honestly as `SOURCE_UNAVAILABLE` without retry hammering or CAPTCHA bypass.
- **Bounded Owner Release Prepared (`data/affiliate/amazon_owner_release_wave10r1.json`):** `15` archive-verified `amazon.de` Route B candidates (`10` `FIRST_BUY_OPTION` + `5` `FIRST_AMAZON_LINK`), each passing `evaluateAmazonCandidate()` and `TwoGateVerifier.verifyOffer()`. Direct `/intern/amazon-continuous?action=activate-released` execution requires `ADMIN_AUDIT_KEY` (unset in sandbox).
- **Autonomous eBay daily run:** preserved untouched (no duplicate commercial batch).

---

## 5. Verification

- `npm run test:gate` (`check_affiliate_consistency.mjs` + `affiliate_quality_gate.test.js`): **7/7 PASS**
- `tests/wave10r_amazon_matching_recovery.test.js`: **7/7 PASS** (covers all 9 Wave 10R §9 scenarios + official kit handling)
- `tests/phase113_amazon_continuous_engine.test.js`: **24/24 PASS**
- `tests/phase116_amazon_practical_matching.test.js`: **17/17 PASS**
- `tests/wave10c_evidence_recovery.test.js`: **8/8 PASS**
- `tests/wave10q_amazon_activation.test.js`: **2/2 PASS**
