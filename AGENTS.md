# AGENTS.md — Repository Guidance for AI Coding Agents

Welcome to `stihl-decoder` (STIHLDecoder.nl).

All coding agents working on this repository must read, adhere to, and execute the repository-specific Agent Skill located at:

[`.agents/skills/stihldecoder-quality-gate/SKILL.md`](.agents/skills/stihldecoder-quality-gate/SKILL.md)

## Key Directives:
1. **Preserve Invariants**: 18,480 canonical parts, 181,394 canonical fitments, >= 843 indexable Dutch SEO parts (expanded cleanly via explicit Wave allowlists, never loosening H1-H7 or DE/NL separation), active Amazon & eBay offers must match canonical registries and runtime eligibility gates (Two-Gate, per-marketplace caps, NL shipping for DE, brand provenance, kill-switches); do not reinstate the legacy 3-ASIN pilot default. Also preserve Wave 7 deliverables (localization >= 99%, zero-PII monitor APIs, feedback UI) and the Machine Passport Manufacturing Year Hotfix invariants.
2. **Smart Local Testing & CI-First Release Workflow (Mandatory for ALL Agents)**:
   - **Never** re-run all ~181 contract suites (`npm test`), full `audit_public_trust_claims.mjs`, or all Playwright tests after every small local edit.
   - During local development, run ONLY targeted fast checks (target 30–90 seconds):
     - Syntax checks (`node --check <changed-files>`) and `git diff --check`
     - `npm run test:gate` (<1s affiliate consistency + Two-Gate check)
     - Only the relevant unit/regression suite(s) (`node tests/<affected>.test.js`) and, for UI/route changes, only the targeted Playwright spec (`npx playwright test tests/e2e/<spec>.spec.js`)
     - If a single test fails, fix and re-run ONLY that failing test and directly related suites.
   - Push to your feature branch and let **GitHub Actions CI** execute the single full release verification (parallelized 6-shard `node-contract-tests`, accelerated `trust-audit`, and cached `browser-e2e` with `workers: 4`). Follow `docs/RELEASE_MERGE_PROTOCOL.md` (1 merge coordinator, no uncoordinated concurrent merges, **no Codex Review**, live production smoke test after merge).
3. **Dual-Gate Verification**: Every Amazon offer must pass Gate 1 (Technical) and Gate 2 (Product/Compatibility) via `TwoGateVerifier.js`. Unverified ASINs must fail closed to `ASIN_IDENTITY_UNVERIFIED`.
4. **No Self-Certified ASINs**: Never rely on freeform text, generic HTTPS URLs, untrusted source types, or `asin_identity_corroborated: true` booleans. Corroboration must link the exact ASIN to the manufacturer, MPN, and physical product via authoritative external catalog/merchant sources. Manufacturer pages with no ASIN must fail closed with `ASIN_IDENTITY_UNVERIFIED`.
5. **Explicit Lifecycle Taxonomy**: Supported offer statuses are `ACTIVE`, `VERIFIED`, `VERIFIED_WITH_INDEPENDENT_ASIN_EVIDENCE`, `PART_COMPATIBILITY_ONLY`, `ASIN_IDENTITY_UNVERIFIED`, `CONFLICTING_EVIDENCE`, `INCORRECT_MATCH_CONFIRMED`.
6. **GS1 Check Digits**: Validate all GTINs with `validateGtin` (`src/affiliate/GtinValidator.js`).
7. **Historical Mismatches**: Consult `src/affiliate/HistoricalMismatches.js` on every cross-reference.
8. **Formulation**: Always `Bevestigde compatibiliteit`, never `Gegarandeerd passend op`.
9. **Shared STIHL Knowledge Bank (mandatory reuse)**: The fifteen STIHL archives that earlier waves called "missing" exist on the owner's workstation at `C:\Users\GelliusSnippe\.agents`. They are organised in `C:\Users\GelliusSnippe\.agents\stihl-knowledge-bank` and exposed through `STIHL_KNOWLEDGE_BANK_PATH`.
   - **Check the bank first.** Before any report, wave or activation that needs manuals, knowledge graphs, OEM numbers, GTINs or model compatibility, run `node scripts/wave8i_knowledge_recovery.mjs` (or `resolveKnowledgeBank()` from `src/knowledge/KnowledgeBankPath.js`). Never write that the archives are missing without checking the configured bank location first.
   - **Access is not absence.** When the runtime cannot read the Windows location, the correct status is `ACCESS_UNAVAILABLE` (an environment problem) and the report must name the required location. Only `NOT_BUILT` on a readable native path means the bank has not been created yet.
   - **Originals stay unchanged.** Copy, hash and read only. Large archives never enter GitHub, the repository or the Render container. Publish only derived, allowed and relevant facts.
   - **A collected fact is not proof.** Imported facts start as `UNVERIFIED_SOURCE_FACT`. Only `DOCUMENTARY_CORROBORATION` from an independent source (official STIHL publication with page or section) may corroborate an offer. A marketplace link never proves itself.
   - **Build, verify, extract:** `node scripts/stihl_knowledge_bank.mjs build --source "C:\Users\GelliusSnippe\.agents"`, then `verify` and `extract` with `--root "C:\Users\GelliusSnippe\.agents\stihl-knowledge-bank"`.
   - **No parallel engine.** Knowledge facts feed `ProductIdentityIndex`; `OfferEvidenceMatcher` and `Two-Gate` still decide every activation.
10. **Production-first admission**: Before any offer is called a new first buy link, compare it with the live `/api/database-monitor/buyable-parts.json` snapshot via `src/affiliate/ProductionAdmission.js`. When that snapshot is unavailable, record no first-purchase claim at all.
11. **Dual Market Activation Policy (NL + DE)**:
    - Every affiliate discovery, recovery, or enrichment agent MUST evaluate and record delivery eligibility for BOTH the Dutch market (`NL`, postcode `1017AB`, `EBAY_NL` rotation `1346-53482-19255-0` / `amazon.nl`) and the German market (`DE`, postcode `10115`, `EBAY_DE` rotation `707-53477-19255-0` / `amazon.de`).
    - Country shipping facts are strictly isolated: record separate `ships_to_nl`/`ships_to_de`, status, shipping cost, evidence, verification timestamp, destination postcode context, and marketplace-valid affiliate URL per country via `src/affiliate/DualMarketShipping.js` and `src/affiliate/MarketContext.js`. Never infer `DE` delivery from `NL` proof or vice versa.
    - Reuse already-verified product identity (`EXACT_MPN`, `EXACT_PART_NUMBER_WITH_CORROBORATION`, `VERIFIED_REPLACEMENT`) and existing stored shipping/evidence caches before making API calls; never duplicate offers or copy Amazon ASINs across marketplaces without independent product-identity and delivery proof.
    - Keep all Two-Gate, authorization, and marketplace cap checks intact and expose per-country NL/DE coverage metrics via `/database-monitor/` and `/api/database-monitor/coverage.json`.
12. **International Database & Feature Parity Policy (NL + DE)**:
    - Maintain **one central database** for machine models (`507` canonical models), parts (`18,480`), fitments (`181,394`), technical specifications, repair intelligence, STIHL Service Kits, variant intelligence, and verified serial registrations (`OfficialSerialAnchorResolver`, `OfficialSerialAliasResolver`, imported MY STIHL records, `SerialChronologyResolver`). Never duplicate canonical data per country or fork a separate German technical/serial database.
    - Every new or expanded machine model, technical specification, repair dataset, maintenance interval, service kit, variant rule, or verified serial record applies automatically to **all supported language versions** (`nl-NL` at `/`, `de-DE` at `/de/`).
    - Country differences are restricted to **interface presentation, language/terminology, commercial marketplace rules (`NL` vs `DE` shipping/affiliate links), SEO indexation gating, and country-specific external checks** (e.g., never present NL `StopHeling.nl` theft lookup as German coverage).
    - Never introduce a publication cap or NL-only feature without explicit justification; protect parity with automated NL vs DE contract tests (`tests/de_international_parity.test.js`) and Playwright browser checks (`tests/e2e/de_international_parity.spec.js`).
