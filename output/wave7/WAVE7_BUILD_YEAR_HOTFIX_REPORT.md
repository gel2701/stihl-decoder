# Wave 7 hotfix — separate build year and purchase year

Date: 2026-12-09
Branch: `fix/wave7-build-year`
Base: `57d5764` (current main)

## What changed

- **Data model** (`src/components/MachineDossierManager.js`)
  - `owner_declared_year` is the owner-declared **build year**. It is no longer an alias of `purchase_year`.
  - `purchase_year` stays the owner-declared **purchase year**.
  - Separate fields: `verified_build_year`, `estimated_build_year`, `production_period_start`, `production_period_end`, `build_year_source`.
  - Removed the incorrect couplings in `createDossierObject`, `saveDossier`, `updateDossierUserData` and `updateDossierFields`.
  - Removed the fallback `owner_declared_year || purchase_year` in aliases, create, save, export/import and shared passports.
  - Added validation (4 digits, 1900..current year) and non-blocking warnings. Warnings never change stored data.
  - Legacy purchase years are kept as purchase years. A legacy record with only `purchase_year` never gets a build year.
- **UI** (`src/components/IntentPageTemplate.js`, `index.html`)
  - Separate optional fields **Bouwjaar** and **Aankoopjaar** in the create form and in the homepage save modal.
  - Both fields are editable later via Mijn Machines → Bewerken.
  - Live warning for a future build year or a build year after the purchase year.
  - Detail view shows build year + source + purchase year + warning.
- **Passport** (`src/components/StihlPassportGenerator.js`)
  - HTML and PNG show **Bouwjaar** with **Bron** and a separate **Aankoopjaar**.
  - Official year is shown when verified; a deviating owner year stays visible and preserved.
  - NL and DE labels.
  - New dependency-free PDF export (`buildPassportPdfContent`, `downloadStihlPassportPdf`) and a PDF button.
  - A user year never raises the evidence status.
- **Shared passport** (`src/components/PublicPassportTemplate.js`)
  - Shared payload keeps `owner_declared_year`, `purchase_year` and `verified_build_year` apart.
  - Public page shows both years and the owner source.
- **Resolver** (`src/TechnicalFieldResolver.js`): no purchase-year fallback into the owner build year.
- **Tests**: `tests/wave7_build_purchase_year_separation.test.js`, registered in `tests/run_current_production_tests.js`.

## Verification

- New suite: 16/16 scenarios pass (2016/2022, only build, only purchase, both empty, no serial, unverified serial, official serial, deviating official/owner, edit build only, edit purchase only, reload, export/re-import incl. legacy, PNG/PDF, validation, DE, shared passport).
- `npm run test:gate`: pass (7/7).
- Related suites pass: `model_first_passport`, `passport_hardening`, `phase79_passport_visibility`, `passport_model_data_integrity`.
- `phase38a_machine_dossier_mvp` fails on the known stale model count (98 vs 51); not related to this change.
- `node --check` and `git diff --check`: clean.
- Live check on the local server (seeded SQLite, 2026-12-09):
  - Form shows Bouwjaar 2016 and Aankoopjaar 2022 as separate fields.
  - Saved record: `owner_declared_year: 2016`, `purchase_year: 2022`, `build_year_source: OWNER_DECLARED`.
  - Passport: Bouwjaar 2016 / Bron: Door eigenaar opgegeven / Aankoopjaar 2022.
  - Edit build year only → purchase stays. Edit purchase year only → build stays. Values survive reload.
  - Future year 2027 blocked with a warning; build 2025 + purchase 2024 gives a warning without changing data.
  - Official 2015 + owner 2017: main year 2015 with official source, owner year 2017 kept apart with a warning.
  - PNG and PDF both contain both years; PDF text verified with `pdftotext`.

## Screenshots

- `output/wave7-form-build-purchase.png` — form with separate Bouwjaar and Aankoopjaar.
- `output/wave7-form-warning.png` — build year after purchase year warning.
- `output/wave7-detail-years.png` — Mijn Machines detail with both years.
- `output/wave7-passport-generated.png` — generated passport (2017/2023).
- `output/wave7-passport-official-deviation.png` — official 2015 vs owner 2017.
- `output/wave7-passport-export.png` — PNG export.
- `output/wave7-passport.pdf` — PDF export.
