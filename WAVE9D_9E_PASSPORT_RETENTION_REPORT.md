# Wave 9D/9E Eindrapport — Smart Machine Passport & Customer Retention

## 1. Preflight & Uitgangssituatie (Wave 9D / Amazon Phase 113B)

- **Wave 9A–9C & eerdere paspoortarchitectuur**: Actief en volledig behouden op `main` (`19aea5b`). Geen openstaande restanten uit Wave 9D vóór start van deze wave (laatste Wave 9-commit was Wave 9C `00d6ac6`).
- **Amazon Phase 113B**: Gemerged op `main` (`4b9708c`, `19aea5b`; `3.446` ACTIVE Amazon-aanbiedingen: `1.617` NL en `1.829` DE over `2.171` unieke onderdelen). Continuous Amazon worker staat klaar op `main` in afwachting van Render-omgevingsvariabelen (Phase 113C verificatiedocs PR #373 in CI).
- **Autonome eBay-workflow (`dual-market-expansion.yml`)**: Ongestoord gelaten; laatste succesvolle run `49167456373` op `2026-12-13T21:39:56Z`. Volgende reguliere dagrun om `08:30 UTC`.

## 2. Machinepaspoort 2.0 & Mijn Machines Dashboard

Uitgevoerd in [MachineDossierManager.js](file:///home/antigravity/gel2701/stihl-decoder/src/components/MachineDossierManager.js) en [IntentPageTemplate.js](file:///home/antigravity/gel2701/stihl-decoder/src/components/IntentPageTemplate.js) met **100% achterwaartse compatibiliteit** voor bestaande V2-dossiers in `localStorage` (`stihl_machine_dossiers_v2`):

- **Uitgebreide dossiervelden**: `purchase_date` (strikt gescheiden gehouden van `owner_declared_year` / bouwjaar), `usage_intensity` (`HOBBY`, `REGULAR`, `PRO`), `operating_hours`, `documents`, `purchase_proof`, `repairs`, en per onderhoudsevent/reparatie optionele `cost_eur` en `parts_replaced`.
- **Totale geregistreerde kosten**: Automatische optelling via `calculateDossierTotalCostEur()` over uitgevoerde onderhoudsevents en reparaties, getoond op het dashboard, per machinekaart en in het machinedetail.
- **Dashboardkaarten (`Mijn Machines`)**: Tonen lokale EXIF-vrije machinefoto (of strakke categorie-icoonweergave wanneer de gebruiker geen foto uploadde, aangezien `stihl_database.json` 0 externe modelafbeeldingen bevat), onderhoudsstatusbadge (`Verlopen` / `Binnenkort` / `Op schema` / `Geen planning`), aantal open reparaties, eerstvolgend gepland onderhoud, totale kosten en directe knoppen voor Paspoort, Onderhoud en Onderdelen.
- **Accountloos & back-upveilig**: Werkt volledig zonder accountregistratie en zonder verplicht serienummer; bestaande JSON-export/-import (`exportDossierBackup` / `importDossierBackup`) behoudt alle nieuwe velden atomair.

## 3. Intelligent Onderhoudsplan & Agenda-export (.ics)

Geïmplementeerd in [PassportMaintenanceIntelligence.js](file:///home/antigravity/gel2701/stihl-decoder/src/passport/PassportMaintenanceIntelligence.js):

- **Strikte bewijsscheiding**:
  - `OFFICIAL_STIHL_DOCUMENTED`: Toont uitsluitend gedocumenteerde STIHL-onderhoudsvoorschriften uit `repairIntelligence.maintenance_intervals` (zoals bij benzinemodellen `MS 260`, `MS 261`, `FS 55`, `BR 600`, `HS 45`).
  - `GENERAL_GUIDANCE`: Algemene gebruiks- en onderhoudsrichtlijnen afhankelijk van aandrijving (`PETROL_2STROKE`, `PETROL_4MIX`, `BATTERY_ELECTRIC`, `CORDED_ELECTRIC`).
  - **Geen verzonnen intervallen**: Modellen zonder gedocumenteerde uren-/tijdsintervallen (`HSA 45`, `SHE 71`) krijgen expliciet `has_official_intervals: false` en een eerlijke kennisgeving (`no_official_intervals_notice`) in plaats van verzonnen fabrieksintervallen.
- **Persoonlijke planning & `.ics`-export**: Berekent eerstvolgend persoonlijk controlemoment op basis van gebruiksintensiteit (`PRO`: 90 dagen, `REGULAR`: 180 dagen, `HOBBY`: 365 dagen; altijd gemarkeerd met `is_official_interval: false`) en biedt directe RFC 5545 `.ics`-agenda-export zonder account.

## 4. Reparatiehistorie & Begeleide Storingsdiagnose

- **Read-only endpoint `GET /api/passport/model-intelligence`** in [server.js](file:///home/antigravity/gel2701/stihl-decoder/server.js): Levert modelgebonden technische specificaties, `RepairSymptomIntelligence`-symptomen, `RepairToPartsIntelligence`-onderdelen, officiële STIHL Service Kits en Two-Gate geverifieerde Amazon/eBay-aanbiedingen per markt (`NL` / `DE`), voorzien van `X-Robots-Tag: noindex, nofollow`.
- **Volledige levenscyclus**: Eigenaar kan per machine een diagnose starten (`OPEN`), bewaren, hervatten (`IN_PROGRESS`), uitgevoerde veilige controles aanvinken, onbevestigde `possible_causes` strikt scheiden van door de eigenaar bevestigde `confirmed_cause`, vervangen onderdelen en kosten loggen, en de reparatie afsluiten (`RESOLVED`/`UNRESOLVED`) — inclusief directe koppeling naar `/storingen/` of `/de/stoerungen/`.

## 5. Aankoopbewijspilot (Privacy-veilig & Beperkt)

Geïmplementeerd in [PurchaseProofParser.js](file:///home/antigravity/gel2701/stihl-decoder/src/passport/PurchaseProofParser.js) en `#modal-purchase-proof`:

- Lokaal parseren van geüploade/geplakte factuur- of kassabontekst met directe maskering (`maskSensitiveReceiptText`) van e-mail, IBAN, telefoonnummers en postcodes vóór weergave.
- Herkent kandidaat-model, serienummer en aankoopdatum voor **verplichte handmatige bevestiging** door de gebruiker.
- **Harde veiligheidsgrens**: Een aankoopbewijs verhoogt **nooit** de officiële STIHL-verificatiestatus (`official_serial_verified: false`, `serial_status: 'SERIAL_UNVERIFIED'`).
- **Afzonderlijke toestemming**: Alleen wanneer de gebruiker actief het losse opt-invinkje aanzet, wordt geanonimiseerde model/serienummer-observatie via `POST /api/field-observation` (`observationSource: 'PURCHASE_DOCUMENT'`) ingestuurd.

## 6. Commerciële Integratie & Two-Gate Compliance

- Elke onderhoudsregel, Service Kit en begeleide storingsdiagnose toont direct geverifieerde OEM-onderdeelnummers en marktgebonden Two-Gate ACTIVE Amazon/eBay-knoppen (`amazon.nl`/`ebay.nl` op NL, `amazon.de`/`ebay.de` op DE) via `getPartAffiliateOffers` + `partitionOffersForMarket` + `validateMarketAffiliateUrl`.
- Klikken wordt gemeten met zowel `window.handleAffiliateClick` als `maintenance_part_click` zonder enige versoepeling van Two-Gate.

## 7. Nederlandse en Duitse Gelijkwaardigheid

- Volledige pariteit tussen `/stihl-paspoort/` (NL) en `/de/maschinenpass/` / `/de/meine-maschinen/` (DE), gevoed vanuit één centrale model-, onderdelen-, Service Kit- en reparatiedatabase.
- Alle nieuwe UI-elementen, onderhoudsadvisering, diagnosestappen, aankoopbewijspilot en `.ics`-exports gebruiken Duitse vakterminologie (`Nutzungsintensität`, `Betriebsstunden`, `Wartungskosten`, `Offene Reparaturen`, `Kaufbeleg`, `Störungsdiagnose`).
- Persoonlijke dossiers blijven lokaal in `localStorage`; gedeelde `/paspoort/:shareId/` routes en model-intelligence API blijven `noindex, nofollow`.

## 8. Privacyvriendelijke Retentietelemetrie

Uitgebreid in [AnalyticsTracker.js](file:///home/antigravity/gel2701/stihl-decoder/src/components/AnalyticsTracker.js), [SiteAnalytics.js](file:///home/antigravity/gel2701/stihl-decoder/src/components/SiteAnalytics.js), [DatabaseMonitorTemplate.js](file:///home/antigravity/gel2701/stihl-decoder/src/components/DatabaseMonitorTemplate.js) en `POST /api/telemetry/event` in [server.js](file:///home/antigravity/gel2701/stihl-decoder/server.js):

- Geregistreerde eventtypes: `MACHINE_ADDED`, `PASSPORT_CREATED`, `PASSPORT_EXPORTED`, `MAINTENANCE_PLAN_CREATED`, `MAINTENANCE_COMPLETED`, `REPAIR_HISTORY_SAVED`, `MAINTENANCE_PART_CLICK`, `RETURNING_VISITOR`.
- **Fail-closed privacy & zero PII**: Wordt alleen opgeslagen bij actieve first-party toestemmings-cookie (`stihl_cookie_consent=granted`) en same-origin aanvraag; persoonlijke serienummers, notities, namen, e-mails en aankoopbewijstekst worden geweigerd/gestript vóór opslag.

## 9. Acceptatietests & Mobiele Performance (Lokaal Gemeten)

Alle 7 verplichte acceptatiemodellen (`MS 260`, `MS 261 C-M`, `FS 55`, `BR 600`, `HS 45`, `HSA 45`, `SHE 71`) zijn geautomatiseerd gevalideerd in NL en DE:

- **Contract & Regressietests (allemaal 100% geslaagd)**:
  - `node tests/wave9d_passport_retention.test.js`: geslaagd (7 modellen NL+DE, API marktscheiding, V2-compatibiliteit, kostenberekening, reparatiecyclus, aankoopbewijs PII-maskering, telemetrie consent-gate & zero-PII).
  - `npm run test:gate` (`check_affiliate_consistency.mjs` + `affiliate_quality_gate.test.js`): 0 overtredingen / 7/7 gates geslaagd.
  - Bestaande regressies: `phase38a_machine_dossier_mvp.test.js` (28/28), `passport_hardening.test.js` (5/5), `passport_model_data_integrity.test.js` (9/9), `de_international_parity.test.js` (8/8), `de18_german_conversion.test.js` (14/14), `wave9b_visibility_revenue.test.js` (5/5), `wave9c_repair_authority.test.js` (4/4).
- **Playwright Browser Tests (Desktop 1280×800 + Mobiel 390×844, NL + DE)**:
  - `tests/e2e/wave9d_passport_retention.spec.js`: 2/2 geslaagd (`NL Desktop` volledige flow + `DE Mobiel 390x844` HSA 45 & nul horizontale overflow).
  - Bestaande E2E-regressies (`passport-and-stopheling`, `model_passport_generation`, `phase91-model-passport`, `de_international_parity`, `affiliate-tracking`): **29/29 geslaagd**.
- **Lokale mobiele Core Web Vitals (`390×844`, Chrome headless op `localhost`)**:
  - `/stihl-paspoort/`: `CLS = 0`, `overflow_px = 0`, `FCP = 896 ms`, `LCP = 1324 ms`, `DOM complete = 1483 ms`.
  - `/de/maschinenpass/`: `CLS = 0`, `overflow_px = 0`, `FCP = 3784 ms`, `LCP = 4208 ms`, `DOM complete = 4348 ms` (koude eerste inline SSR render van ~7,3 MB bestaande anchor-payload; nieuwe model-intelligence wordt lazy opgehaald zonder verdere HTML-verzwaring).
  - *Onderscheid*: Bovenstaande zijn lokale browsermetingen; werkelijke bezoekersretentie en CrUX-data worden pas na live uitrol en voldoende verkeer meetbaar.

## 10. CI, Merge & Live Productievalidatie

Wordt aangevuld direct na PR-aanmaak, GitHub Actions CI, merge naar `main` en live smoketest op `https://www.stihldecoder.nl/`.
