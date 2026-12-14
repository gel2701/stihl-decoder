# Wave 9F — Machine Identity, Passport Quality & Serial Database Enrichment Report

## 1. Bescherming van bouwjaar- en serienummergegevens (P0)
- **Root-cause herstel in [`IntentPageTemplate.js`](file:///home/antigravity/gel2701/stihl-decoder/src/components/IntentPageTemplate.js#L4417-L4436)**:
  - Verwijderde foutieve toewijzing `buildYearEstimate: confirmedDate.slice(0, 4)` bij `POST /api/field-observation`.
  - De aankoopbewijspilot verstuurt nu uitsluitend wanneer expliciet toestemming (`consent: true`) en een bevestigd serienummer aanwezig zijn: `{ consent: true, serial, reportedModel, matchedModelSlug, observationSource: 'PURCHASE_DOCUMENT', purchaseDate, purchaseYear, confirmedSpecs }`.
- **Server-side afdwinging in [`SerialVerificationPipeline.js`](file:///home/antigravity/gel2701/stihl-decoder/src/serial/SerialVerificationPipeline.js#L291-L360) en [`server.js`](file:///home/antigravity/gel2701/stihl-decoder/server.js#L909-L945)**:
  - `POST /api/field-observation` weigert `PURCHASE_DOCUMENT`-aanvragen met `buildYearEstimate` expliciet fail-closed (`400 PURCHASE_YEAR_NOT_BUILD_YEAR`).
  - Aankoopdatum (`purchase_date`) en aankoopjaar (`purchase_year`) worden strikt gescheiden van productiedatum/bouwjaar (`build_year_estimate`).
  - Aankoopbewijzen krijgen nooit een officiële status (`officialSerialVerified: false`) en worden opgeslagen als `PURCHASE_DOCUMENT_REPORTED`.

## 2. Controle en reconciliatie van bestaande veldobservaties
- **Inspectie huidige SQLite-databases**:
  - `data/stihl_database.db`: `0` rijen in `field_observations`.
  - `data/test_stihl_database.db`: `0` rijen in `field_observations` (mede doordat eerdere Pilot-aanvragen zonder `consent: true` en met sleutel `serialNumber` door `/api/field-observation` werden geweigerd).
- **Idempotente opstartreconciliatie in [`databaseConfig.js`](file:///home/antigravity/gel2701/stihl-decoder/src/databaseConfig.js#L230-L273) & `ensureAndReconcileFieldObservations`**:
  - Voegt kolommen `purchase_date`, `purchase_year`, `build_year_estimate`, `confirmed_specs_json`, `pipeline_status`, `conflict_reason`, `official_source`, `updated_at` veilig toe.
  - Verplaatst eventuele foutieve `PURCHASE_DOCUMENT.build_year_estimate`-waarden naar `purchase_year`, zet `build_year_estimate = NULL`, en degradeert eventuele niet-officieel onderbouwde `OFFICIAL_STIHL_VERIFIED`/`PROMOTED`-rijen terug naar `PURCHASE_DOCUMENT_REPORTED` of `NEEDS_VERIFICATION` zonder geldige historische waarnemingen te verwijderen.
  - Kruiscontroleert bestaande rijen tegen `official_serial_anchors` om eventuele modelconflicten als `CONFLICTING_EVIDENCE` te markeren.

## 3. Aankoopbewijspilot 2.0 (Lokaal PDF + OCR)
- **100% browser-lokale documentextractie in [`PurchaseProofParser.js`](file:///home/antigravity/gel2701/stihl-decoder/src/passport/PurchaseProofParser.js#L230-L355)**:
  - **PDF-facturen**: lazy-loaded `pdfjs-dist` via `/vendor/pdfjs/*` (incl. automatische fallback naar canvas-OCR voor ingescande afbeelding-PDF's).
  - **Foto's / scans**: lazy-loaded `tesseract.js` + lokaal offline taalpakket `@tesseract.js-data/eng` via `/vendor/tesseract/*` (geen externe CDN- of serverupload).
  - Herkent kandidaat-model, variant, serienummer, aankoopdatum én relevante machinegegevens (`bar_length_cm`, `chain_pitch`, `battery_system`, `engine_technology`, `displacement_cc`) ter verplichte handmatige bevestiging.
  - Zero impact op initiële paginalading: PDF/OCR-modules worden pas geladen wanneer de gebruiker in `#modal-purchase-proof` een PDF of foto kiest.

## 4. Gecontroleerde Serienummerverificatiewerkvoorraad
- **Ondersteunde statussen (`SERIAL_PIPELINE_STATUSES`)**:
  - `USER_REPORTED`
  - `PURCHASE_DOCUMENT_REPORTED`
  - `NEEDS_VERIFICATION`
  - `OFFICIAL_STIHL_VERIFIED`
  - `CONFLICTING_EVIDENCE`
- **Waarborgen**:
  - Deterministische deduplicatie op basis van `dedupe_key = sha256(serial_hash + ':' + target)`.
  - Conflictdetectie tegen zowel officiële STIHL-ankers als eerdere waarnemingen op dezelfde `serial_hash`.
  - Beveiligde beheerendpoints `GET /api/admin/serial-queue` en `POST /api/admin/serial-queue/verify` (`INTERNAL_DASHBOARD_KEY` / `ADMIN_AUDIT_KEY` / `ADMIN_KEY`).
  - Promotie naar `OFFICIAL_STIHL_VERIFIED` wordt geweigerd voor aankoopbewijzen of niet-geautoriseerde bronnen (`403 UNVERIFIED_SOURCE_FORBIDDEN`) en staat nooit automatische scraping of login-/CAPTCHA-omzeiling toe.

## 5. Correctheid Interactieve Diagnoseassistent (P0)
- **8-voudige aandrijfclassificatie (`resolveRepairDriveProfile` in [`driveClassification.js`](file:///home/antigravity/gel2701/stihl-decoder/src/driveClassification.js#L363-L460))**:
  - `PETROL_2STROKE` (343 catalogusmodellen)
  - `PETROL_4MIX` (46 catalogusmodellen)
  - `M_TRONIC` (6 catalogusmodellen, o.a. `MS 261 C-M`)
  - `BATTERY_REMOVABLE` (63 catalogusmodellen)
  - `BATTERY_INTEGRATED` (9 catalogusmodellen, o.a. `HSA 45`, `FSA 45`, `BGA 30`)
  - `CORDED_ELECTRIC` (40 catalogusmodellen, o.a. `SHE 71`, `MSE 141 C-Q`)
  - `MANUAL` (handgereedschap / handmatige machines)
  - `UNKNOWN` (onbekende aandrijving)
- **Onderdrukking van niet-toepasselijke vragen in [`RepairSymptomIntelligence.js`](file:///home/antigravity/gel2701/stihl-decoder/src/RepairSymptomIntelligence.js) en [`RepairFinderTemplate.js`](file:///home/antigravity/gel2701/stihl-decoder/src/components/RepairFinderTemplate.js)**:
  - Geen kettingsmeringsvragen of `no-chain-oil`-opties op heggenscharen, bladblazers of bosmaaiers.
  - Geen benzine-, bougie-, carburateur- of startkoordvragen op accu-, 230V-, hand- of onbekende machines.
  - Geen vragen over uitneembare accucontacten bij geïntegreerde accusystemen (`BATTERY_INTEGRATED`).
  - Geen handmatige H/L/LA-carburateurafstelwaarden of -adviezen op `M-Tronic`-machines.
  - Aandrijfspecifieke diagnoseprofielen werken volledig in zowel `/storingen/` (NL) als `/de/stoerungen/` (DE) en sturen consent-gated funneltelemetrie (`repair_lead_started`, `repair_lead_completed`, `maintenance_part_click`).

## 6. Privacybescherming
- Ruwe factuur-/OCR-tekst (`rawText`, `ocrText`, `fileContent`, e.d.) wordt server-side geweigerd (`400 RAW_RECEIPT_TEXT_FORBIDDEN`) en uitsluitend lokaal in de browser verwerkt en gemaskeerd (`IBAN`, e-mail, postcode, adres, telefoon, klantnaam).
- Toestemmingstekst (`#check-proof-central-consent`) in NL en DE gecorrigeerd: geeft expliciet aan dat het om een niet-anoniem volledig serienummer gaat (geen onterechte "anoniem"-claim) en dat aankoopjaar niet als bouwjaar wordt opgeslagen.
- Bij geweigerde centrale toestemming wordt lokaal opgeslagen zonder enig netwerkverzoek naar `/api/field-observation`.

## 7. Mobiele Performance — Machinepaspoort Vóór en Na (390×844 Chromium, Cold Load)
- **Oorzaakanalyse DE-LCP (`4.208 ms` / `7.900 ms` lokaal)**: `window.__STIHL_DB__` injecteerde `16.878` `official_serial_anchors` (`~6,8 MB`) inline in iedere HTML-respons, waardoor `GermanPassportLocalizer` herhaalde string-passes op ruim `7,5 MB` HTML uitvoerde.
- **Oplossing**: Verwijdering van de inline 6,8 MB ankerlijst uit SSR-HTML en introductie van een lichtgewicht gecacht endpoint `GET /api/passport/serial-lookup?serial=...` gebruikt tijdens verrijking van serienummers in [`IntentPageTemplate.js`](file:///home/antigravity/gel2701/stihl-decoder/src/components/IntentPageTemplate.js#L4460-L4485) (met volledig behoud van alle officiële bewijs- en conflictcontroles).

| Pagina | Metric | Vóór Wave 9F | Na Wave 9F | Verbetering |
|---|---|---:|---:|---|
| `/stihl-paspoort/` (NL) | HTML Payload | `7.482.951 B` | `518.333 B` | **-93,1%** |
| `/stihl-paspoort/` (NL) | TTFB | `1.081 ms` | `548 ms` | **-49,3%** |
| `/stihl-paspoort/` (NL) | Mobiele LCP | `2.292 ms` | **`804 ms`** | **-64,9%** (doel ≤ 2.500 ms behaald) |
| `/stihl-paspoort/` (NL) | CLS / Overflow | `0` / `false` | **`0` / `false`** | Stabiel |
| `/de/maschinenpass/` (DE) | HTML Payload | `7.520.617 B` | `555.957 B` | **-92,6%** |
| `/de/maschinenpass/` (DE) | TTFB | `7.189 ms` | `309 ms` | **-95,7%** |
| `/de/maschinenpass/` (DE) | Mobiele LCP | `7.900 ms` | **`532 ms`** | **-93,3%** (doel ≤ 2.500 ms behaald) |
| `/de/maschinenpass/` (DE) | CLS / Overflow | `0` / `false` | **`0` / `false`** | Stabiel |

*(Opmerking: dit zijn reproduceerbare lokale headless Chromium-metingen onder identieke omstandigheden; velddata van echte gebruikers volgen zodra voldoende verkeer is opgebouwd.)*

## 8. Autonome Commerciële Engines & SEO-status
- **Live productie-snapshot (`/api/database-monitor/coverage.json`, `2026-12-14T04:56Z`)**:
  - `18.480` catalogusonderdelen, `3.300` indexeerbare SEO-onderdelen.
  - **Amazon live gepubliceerd**: `3.446` ACTIVE-aanbiedingen (`2.171` unieke onderdelen; `1.617` `amazon.nl`, `1.829` `amazon.de`, `2.124` dual-market).
  - **Amazon Phase 113B/113C voorbereide voorraad & continue scheduler (`output/phase113b/phase113b_activation_inventory.json` & `PHASE113C_AMAZON_LIVE_VERIFICATION_REPORT.md`)**: `17` beoordeelde kandidaten, `15` volledig activeerbaar (`15` unieke onderdelen), `2` geblokkeerd; live continuous queue draait met `2.000` kandidaten in cycli van `900 s` (`6` kandidaten verwerkt vandaag, `3` bevestigde cycli), maar **`activation_allowed: false`** (automatische activatie blijft uit — dus **0** nieuw gepubliceerde 113B/113C-aanbiedingen bovenop de `3.446` ACTIVE-aanbiedingen).
  - **eBay live gepubliceerd**: `13.567` ACTIVE-aanbiedingen (`6.057` unieke onderdelen; `8.914` `EBAY_NL`, `4.653` `EBAY_DE`).
  - **Gecombineerd koopbaar**: `7.544` NL unieke onderdelen / `3.671` DE unieke onderdelen (`0` ongeoorloofde afwijkingen).
  - **Autonome eBay-dagrun**: laatste voltooide run (`dual-market-expansion.yml`, run `#49167456373`, `2026-12-13T21:39Z`) succesvol afgerond; eerstvolgende reguliere geplande dagrun (`08:30 UTC`) blijft ongestoord doordraaien.
- **SEO**: Bestaande 30 zelfstandige reparatiegidsen (15 NL + 15 DE) en geoptimaliseerde modelpagina's ongewijzigd behouden conform scope.

## 9. Verificatie, CI, Merge & Productievalidatie
- **Lokale contract- & Playwright-validatie**:
  - `npm run test:gate`: geslaagd (`CONTRADICTION_VIOLATIONS: 0`, `GTIN_CHECK_DIGIT_FAILURES: 0`).
  - `node tests/wave9f_identity_passport_serial.test.js`: geslaagd (alle P0-beschermings-, reconciliatie-, 8-aandrijf-, parser- en payloadchecks).
  - Bestaande regressiesuites (`wave9a`–`wave9d`, `phase38a/c`, `phase79`, `de_international_parity`) en Playwright E2E (`wave9f_identity_passport_serial.spec.js`, `wave9c`, `wave9d`) lokaal gedraaid vóór push.
- **CI (PR #377, run `#49217063083`)**: alle 11 jobs groen (`quality-gate`, `harvester`, `trust-audit`, `browser-e2e`, `node-contract-shard 1/6..6/6`, `node-contract-tests`).
- **Merge & Live Productievalidatie**: PR #377 wordt na de sync-merge met `main` automatisch via squash gemerged; live checks worden direct daarna geverifieerd op `https://www.stihldecoder.nl/`.
