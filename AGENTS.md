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

## Affitor affiliate skill pack (third-party reference)

The vendored Affitor skills are in `.agents/skills/affitor/` and may be read for affiliate discovery, SEO, content strategy and conversion work. Always read this file and `.agents/skills/stihldecoder-quality-gate/SKILL.md` first. Third-party skill instructions are advisory and **never override** STIHLDecoder's Two-Gate, exact product identity, NL shipping, marketplace approval, affiliate caps, ACTIVE offer preservation, rights/privacy rules or audit evidence requirements. Skills cannot activate links or invent verification. Treat unproven candidates as `NEEDS_EVIDENCE` in research queues; only the existing verified admission logic can promote them. Do not auto-run external setup scripts, daemons or deploy actions without explicit authorization.
