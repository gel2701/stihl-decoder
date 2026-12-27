# Wave 10R — Amazon Matching Regression Recovery & German Commercial Expansion Report

**Date:** 2026-12-27
**Branch:** `wave10r` (PR #553 squash `4ba68aedbf19a07082c5e269046705ca98da4261`; follow-up release on `wave10r-final`)
**Production baseline (08:59:05Z):** `19,192` ACTIVE (`15,592` eBay / `3,600` Amazon), `8,459` unique buyable parts (`NL 7,737` / `DE 4,802` / `both 4,080`)
**Production after Wave 10R batches (08:59:59Z):** `19,217` ACTIVE (`15,592` eBay / `3,625` Amazon), `8,463` unique buyable parts (`NL 7,742` / `DE 4,803` / `both 4,082`)

---

## 1. Owner Policy Clarification (Registered in `docs/AGENT_COORDINATION.md`)

Restored the practical **Compatibility First** and **Activation First** policy:

- An exact, credible mention of the STIHL part number in the Amazon **product title OR description OR bullets/features OR technical specifications OR explicit OEM replacement references** is sufficient for product identification when the product type and compatibility match and no contradictory information exists.
- A separate observed manufacturer MPN, GTIN or independent document naming the ASIN is **not** a universal requirement.
- Unknown brand on a valid Route B listing is classified honestly as `UNVERIFIED_AFTERMARKET`, never as `GENUINE_STIHL`. The observed STIHL reference is stored separately from `manufacturer_part_number`.
- No MPN, brand or GTIN is invented.

---

## 2. Proven Regressions Fixed

1. **`src/affiliate/AmazonMatchingPolicy.js`**
   - `titleMentionsPart()` uses full 11-digit part-number boundaries instead of stripped digit substrings.
   - `listingEvidence()` inspects `TITLE`, `DESCRIPTION`, `BULLETS`, `TECHNICAL_SPECS` and `OEM_REFERENCE`, preserving source and observed text.
   - `routeFieldsForOffer()` stores provenance (`listing_part_number_source`, observed snippet, product-type source).
2. **`src/affiliate/AmazonContinuousEngine.js`**
   - Removed the `TITLE_MISSING_PART_NUMBER_BODY_MENTIONS_PART` hard block.
   - Allowed multiple part numbers when proven supersession or explicit compatibility/replacement references exist.
   - Allowed official STIHL service kits and multipacks with their own exact canonical part number without packaging blocks.
   - Honest `UNVERIFIED_AFTERMARKET` classification and separate `observed_stihl_reference`.
   - **Wave 10R follow-up:** explicit delivery refusal text (`kan niet worden verzonden`, `kann nicht an …`, `cannot be dispatched`, `does not ship to`, etc.) now blocks NL and DE delivery proof even when a legacy `ships_to_nl: true` flag is stored. **67 archive rows** that would otherwise pass are correctly blocked.
   - **Wave 10R follow-up:** a bare `ships_to_nl` flag or URL without observed delivery text is no longer accepted as delivery proof. This aligns engine READY with the registry's TwoGate shipping-evidence requirement and blocks **218 archive rows** that previously could not be activated. `READY_FOR_ACTIVATION` on the archive is now `2,100` rows (all with observed delivery text).
3. **`src/affiliate/TwoGateVerifier.js`**
   - Route B / `AMAZON_LISTING_COMPATIBLE` aftermarket offers with an observed STIHL reference pass without requiring a separate manufacturer `mpn`.
4. **`scripts/wave10q_amazon_activation.mjs`**
   - Uses the central `evaluateAmazonCandidate()` and existing offer builder with all available source fields; missing-evidence reasons are derived only from actual evaluation output.

---

## 3. Historical Measurement Recovery (`scripts/wave10r_historical_measurement.mjs`)

Measured read-only on the same 9,023-row evidence archive with `productionActivationAllowed: true` (baseline ACTIVE offers excluded as `ALREADY_ACTIVE`). Reference dates match the historical waves.

| Historical set | Recorded baseline | Re-evaluated at reference date | Current separation |
| --- | --- | --- | --- |
| Phase 116 READY | `275` rows / `249` parts / `99` activations | `169` `ALREADY_ACTIVE`, `86` `READY`, `20` `NEEDS_EVIDENCE`, `0` `REJECTED` | `169` already active (not regression); `14` refusal-blocked + `6` missing delivery text; `0` evidence aging |
| Phase 121A Route B (`amazon.de`) | `318` rows / `288` parts, all Route B without independent ASIN relation | with Phase 117 same-ASIN recovery: `197` `ALREADY_ACTIVE`, `104` `READY`, `17` `NEEDS_EVIDENCE`, `0` `REJECTED` | `197` already active (not regression); `15` refusal-blocked + `2` missing delivery text; `0` evidence aging |

**Evidence aging separation:** between the reference dates (`2026-12-14` / `2026-12-17`) and `2026-12-27`, **0 rows** shift from READY to NEEDS because of time. The historical READY sets rest on `NL_CONFIRMED` observations (no 30-day expiry) and carry no DE ledger rows. The archived DE 10115 ledger merge is reported separately in §4.

**Current archive status:** `2,644` `ALREADY_ACTIVE` (excluded), `2,100` `READY_FOR_ACTIVATION` (`1,002` unique parts, all `amazon.de`), `4,223` `NEEDS_EVIDENCE`, `56` `REJECTED`.

### Per restored rule — current READY rows the old restriction blocked

| Restored rule | READY rows | Notes |
| --- | ---: | --- |
| Part number only in description/bullets/specs/OEM ref (`TITLE_MISSING_PART_NUMBER_BODY_MENTIONS_PART`) | `290` | `207` DESCRIPTION + `83` BULLETS |
| Route B without independent ASIN relation (old universal ASIN relation) | `2,100` | all current READY rows |
| No observed manufacturer MPN (old universal MPN) | `2,099` | observed STIHL reference only; no invented MPN |
| Honest `UNVERIFIED_AFTERMARKET` classification | `1,932` | never labelled genuine STIHL |
| Multiple title part numbers allowed via supersession/compat ref | `127` | listing text: `287` rows |
| Official kit/multipack canonical parts no longer blocked for packaging | `7` rows / `5` parts | includes `41470074102` Service Kit 41; `48127106059` official 2-piece blade |
| Explicit delivery refusal newly blocked (correctness fix) | `67` | no longer creates invalid buy links |
| Bare flag/URL without delivery text newly blocked (correctness fix) | `218` | cannot satisfy TwoGate/registry shipping evidence |

These attribution counts overlap; they are not additive as mutually exclusive regressions.

Top remaining `NEEDS_EVIDENCE` reasons (current archive): `NL_DESTINATION_NOT_EVIDENCED` `2,309`; `PACKAGE_QUANTITY_MISMATCH` `616`; `MISSING_DE_OR_NL_DELIVERY_PROOF` `334`; `NO_DELIVERY_FACT` `292`; `AMBIGUOUS_KIT_OR_ASSEMBLY` `285`; `AMBIGUOUS_MULTIPLE_PART_NUMBERS` `153`; `NO_DE_OR_NL_DELIVERY_FACT` `146`; `PRODUCT_TYPE_MISMATCH_COMPLETE_MACHINE` `45`; `TITLE_MISSING_PART_NUMBER` `32`; `PROVEN_MISMATCH_DIFFERENT_PART_NUMBER` `9`.

---

## 4. German Delivery (`10115` Berlin) Without Creators API

- **Live browser check on `amazon.de`:** blocked by robot check (`captcha: true`) / earlier HTTP 503 → recorded honestly as `SOURCE_UNAVAILABLE`. No CAPTCHA bypass, proxy rotation or unauthorized bulk extraction was used. No new live NL `1017 AB` or DE `10115` observation could be captured.
- **Archived DE evidence reused:** 10115 Berlin delivery ledgers (`amazon_de1_evidence_raw.json`, `de10`, `de13`, `de14`): **1,685** deliverable ASINs with positive delivery text, `buy_control: true`, `deliverable: true`, HTTP 200 and postcode `10115`. After correct ACTIVE exclusion only **2 non-active READY rows** remained (`3` rows across `2` parts including the NL-only record) and both were placed in `wave10r2`:
  - `41341200653` / `B0HRDDGD48` — DE ledger observation `2026-12-07T20:55:21Z`, direct 10115 delivery text; first direct German buy link for this part.
  - `41374001350` / `B0F66PB94P` — DE ledger observation `2026-12-12T19:56:01Z`; this part already had DE delivery via another offer.
- Dutch and German delivery proofs remain strictly isolated (`NL_CONFIRMED` vs `DE_CONFIRMED` / `shipping_evidence_de`); the test suite covers that proofs cannot be swapped. `ships_to_de` and DE delivery are only emitted for a fresh dated German proof (`<=30` days) with observed delivery text and no refusal.
- `amazon.nl` was not queried live; the archived NL evidence context remains `NL_CONFIRMED`. No DE proof was used for an NL claim and vice versa.

---

## 5. Commercial Execution Batches & Production Growth

Reviewed 25-candidate priority shortlist plus 3 fresh-DE rows; 27 candidates were server-evaluated through `activate-released` with full archive fields (title, description, bullets, OEM refs, delivery evidence). **25 new ACTIVE `amazon.de` offers** were published. Two r2 candidates failed TwoGate due to missing delivery text (fixed in the follow-up: they now correctly evaluate as `NEEDS_EVIDENCE`).

| Batch | Candidates | Activated | Contents |
| --- | ---: | ---: | --- |
| `wave10r1` (`WAVE10R-OWNER-RELEASE-2026-12-27-R1`) | `15` | `15` | 4 Wave 10Q zero-buy parts + 11 parts without Amazon coverage; 3 description-only Route B (`41470074102`, `36860000056`, `48127106059`) |
| `wave10r2` (`WAVE10R-OWNER-RELEASE-2026-12-27-R2`) | `12` | `10` | 9 no-Amazon-coverage parts + 3 fresh-DE/Amazon.de rows; 2 description-only (`41374001350` offers); `42827016300` and `11410201203` blocked (no delivery text) |
| **Total** | **`27`** | **`25`** | Production dry-run: `15/15` + `12/12` READY; apply: `15` ACTIVE + `10` ACTIVE |

### Required growth metrics

| Metric | Result |
| --- | ---: |
| Controlled/evaluated Amazon.de products in release batches | `27` (28 reviewed incl. excluded `49505100301`) |
| Exact part-number matches | `27` (20 title + 5 description-only activated; 2 blocked rows were title matches) |
| Matches only from description/bullets/features | `5` activated (`41470074102`, `36860000056`, `48127106059`, `B0F66PB94P`, `B0F5PJTKZ9`) |
| Confirmed German deliveries used | `2` non-active READY rows with fresh 10115 proof, both activated |
| New ACTIVE Amazon.de offers | **`25`** (`3,600 → 3,625` Amazon ACTIVE; `1,962 → 1,987` amazon.de marketplace offers; overlay `154 → 179`, registry baseline `3,579` unchanged) |
| New unique buyable parts | **`4`**: `11480302015`, `40097109600`, `41470074102`, `42441202300` |
| New amazon.de marketplace coverage | **`23` parts** (4 zero-buy + 19 existing parts; includes `41341200653` previously only `amazon.nl`) |
| First direct German buy links | **`1` part** with new confirmed DE delivery: `41341200653` (`B0HRDDGD48`; `/de/ersatzteil/41341200653/` direct link) |
| Confirmed DE delivery market | `DE 4,802 → 4,803` (+1); NL `7,737 → 7,742` (+5, incl. 4 new parts + `48127106059`) |
| Unique buyable parts total | `8,459 → 8,463`; both markets `4,080 → 4,082`; NL-only `3,657 → 3,660`; DE-only `722 → 721` |
| eBay ACTIVE | `15,592` unchanged; autonomous daily run not duplicated |

**Live page check:** the 4 new unique parts return HTTP 200 on their NL part pages with the new direct `amazon.de/dp/...?tag=srihldecode00-21` link; the DE pages show the search fallback because those offers have NL delivery proof only (no invented DE delivery). `41341200653` returns HTTP 200 on `/de/ersatzteil/41341200653/` with the direct `amazon.de/dp/B0HRDDGD48?tag=srihldecode00-21` link.

### Official kits and multipacks (§7)

- Official STIHL **Service Kit 41** (`41470074102`, `B0FB3X8TB5`) passed via description-only Route B as `GENUINE_STIHL` and was activated; packaging/set words no longer block a canonical official kit number.
- Official STIHL spare blade multipack (`48127106059`, `B086XG5G4B`, listing contains two blades) activated via description-only Route B.
- Arbitrary composed sets remain blocked by `MULTI_COMPONENT_SET_RE` / packaging rules unless they are the canonical kit part itself. `49505100301` (`B0HN7SMWL3`) was excluded from release because the listing names Nilfisk RE-series machines instead of STIHL; application compatibility is unclear.

### Remaining blocks (honest causes)

- **Live source access:** `amazon.de` / `amazon.nl` browser checks hit robot check / HTTP 503 → `SOURCE_UNAVAILABLE`; Creators API not configured.
- **Delivery evidence:** `MISSING_DE_OR_NL_DELIVERY_PROOF` (`334`), `NO_DELIVERY_FACT` (`292`), `NO_DE_OR_NL_DELIVERY_FACT` (`146`), `NL_DESTINATION_NOT_EVIDENCED` (`2,309`) — these need a real observed destination/delivery text; a postcode flag alone is not proof.
- **Explicit refusals:** `67` archive rows previously treated as deliverable now correctly blocked; `101` refusal rows total (`29` already active preserved, `72` now NEEDS_EVIDENCE).
- **Bare delivery flags:** `218` rows without delivery text blocked after the consistency fix; `42827016300` and `11410201203` remain `NEEDS_EVIDENCE` until delivery text is observed, not activated on a flag alone.
- **Packaging/assemblies and ambiguity:** `285` kit/assembly, `153` multiple-part ambiguity, `616` package-quantity mismatch; `56` `REJECTED` (including complete machines and proven different part numbers).
- **Zero-buy parts:** 4 activated; `49505100301` excluded (Nilfisk listing); other Wave 10Q zero-buy rows have no valid delivery/delivery text or are explicit refusals (`42827900301`, `00001205111`).
- **Running automation:** Amazon continuous worker observed at `08:41Z` with `200` processed today, `12` READY, `0` new ACTIVE; eBay daily run active without duplicate batch. Wave 10R used separate bounded owner releases only.

---

## 6. Verification

- `tests/wave10r_amazon_matching_recovery.test.js`: **8/8 PASS** — all Wave 10R §9 scenarios, official kit, explicit delivery refusal, and bare NL flag without delivery text.
- Related suites (`phase113_amazon_continuous_engine`, `phase116_amazon_practical_matching`, `wave10c_evidence_recovery`, `wave10q_amazon_activation`): **59/59 PASS** together with Wave 10R.
- `npm run test:gate`: **7/7 PASS**.
- PR #553 CI: **10/10 green** (`quality-gate`, 6 shards, `node-contract-tests`, `trust-audit`, `browser-e2e`); squash `4ba68aedbf19a07082c5e269046705ca98da4261`; production `4ba68aed` deployed and observed at `2026-12-27T08:58:32Z`.
- Production dry-run/apply evidence: `output/wave10r/prod_dryrun_wave10r1_after_fix.json`, `prod_dryrun_wave10r2.json`, `prod_apply_wave10r1.json`, `prod_apply_wave10r2.json`; before/after snapshots `buyable_pre_apply.json`, `buyable_after_wave10r_batches.json`.
- Historical measurement evidence: `output/wave10r/historical_measurement.json` / `.md` (script `scripts/wave10r_historical_measurement.mjs`).
