# STIHLDecoder — Wave 9C: Repair Search Authority & Commercial Growth Report

**Datum:** 14 december 2026  
**Basiscommit:** `05e0060` (Wave 9B PR #369)  

---

## 1. Curated Indexable Repair Authority Pages (15 NL + 15 DE)

Om organische zoekopdrachten met hoge reparatie- en aankoopintentie gericht op te vangen zonder dunne massapagina's te genereren, is een strikt begrensde allowlist (`REPAIR_AUTHORITY_ALLOWLIST` in `src/repair/RepairAuthorityCatalog.js`) geïmplementeerd van exact **15 zelfstandige pagina's per taal** (`nl-NL` onder `/reparatie/<slug>/`, `de-DE` onder `/de/reparatur/<slug>/`).

- **Selectiebasis**: GSC-prioriteitsmodellen (`MS 261`, `MS 260`, `MS 230`, `MS 170`, `MS 180`, `044`, `029`, `024`, `MS 341`, `FS 55`, `BR 600`, `HS 45`, `TS 410`) waarvoor gedocumenteerde technische waarden, bewezen catalogusonderdelen/Service Kits én bevestigde NL- en DE-koopaanbiedingen aantoonbaar aanwezig zijn. Er zijn geen zoekvolumes verzonnen.
- **Inhoud & bewijsdiscipline (`src/components/RepairAuthorityPageTemplate.js`)**:
  - Logische, veilige diagnosevolgorde en modelgebonden controles.
  - Expliciet onderscheid tussen **mogelijke oorzaken** (geen definitieve werkplaatsdiagnose) en geverifieerde feiten.
  - Strenge scheiding tussen **modelgebonden specificaties** (bougie, elektrodenafstand, ontstekingsluchtspleet, carburateurtype en H/L/LA-instellingen, toerentallen, klepspeling, aanhaalmomenten) en **algemene STIHL onderhouds- & veiligheidstips**.
  - Bewezen OEM-onderdelen en officiële STIHL Service Kits met directe NL- en DE-affiliatelinks (na eenmalige Two-Gate- en landspecifieke verzendvalidatie) en duidelijke koppelingen naar modelpagina, onderdelencatalogus, begeleide storingszoeker en Machinepaspoort.
  - Volledige SEO-kwaliteit: `index, follow`, self-canonical, wederkerige `hreflang="nl-NL"` / `hreflang="de-DE"`, geldige `WebPage` + `FAQPage` JSON-LD en opname in `sitemap-nl.xml` en `/de/sitemap.xml` (`src/components/SitemapGenerator.js`).
- **Anti-cannibalisatie & 404-bescherming**:
  - Gefilterde queryroutes (`/storingen/?model=...` en `/de/stoerungen/?modell=...`) blijven strikt `noindex, follow`.
  - Niet in de allowlist opgenomen `/reparatie/*`- en `/de/reparatur/*`-paden geven fail-closed HTTP `404`; paden zonder afsluitende slash geven `301` naar de canonieke URL met slash.
  - Modelpagina's (`ModelPageTemplate.js` en `GermanPages.js`) en het `/storingen/` / `/de/stoerungen/`-overzicht linken rechtstreeks naar deze gidsen.

### Overzicht van de 15 gepubliceerde reparatiegidsen (NL + DE)

| # | Model | NL URL | DE URL |
|---|---|---|---|
| 1 | MS 261 | `/reparatie/ms-261-start-niet/` | `/de/reparatur/ms-261-startet-nicht/` |
| 2 | MS 261 | `/reparatie/ms-261-geen-kettingolie/` | `/de/reparatur/ms-261-kettenschmierung/` |
| 3 | MS 260 | `/reparatie/ms-260-slaat-stationair-af/` | `/de/reparatur/ms-260-geht-im-leerlauf-aus/` |
| 4 | MS 260 | `/reparatie/ms-260-start-niet/` | `/de/reparatur/ms-260-springt-nicht-an/` |
| 5 | MS 230 | `/reparatie/ms-230-start-niet/` | `/de/reparatur/ms-230-springt-nicht-an/` |
| 6 | MS 170 | `/reparatie/ms-170-start-niet/` | `/de/reparatur/ms-170-springt-nicht-an/` |
| 7 | MS 180 | `/reparatie/ms-180-verliest-vermogen/` | `/de/reparatur/ms-180-leistungsverlust/` |
| 8 | 044 | `/reparatie/044-start-niet/` | `/de/reparatur/044-springt-nicht-an/` |
| 9 | 029 | `/reparatie/029-carburateur-probleem/` | `/de/reparatur/029-vergaser-probleme/` |
| 10 | 024 | `/reparatie/024-slaat-stationair-af/` | `/de/reparatur/024-geht-im-leerlauf-aus/` |
| 11 | MS 341 | `/reparatie/ms-341-verliest-vermogen/` | `/de/reparatur/ms-341-leistungsverlust/` |
| 12 | FS 55 | `/reparatie/fs-55-start-niet/` | `/de/reparatur/fs-55-springt-nicht-an/` |
| 13 | BR 600 | `/reparatie/br-600-verliest-vermogen/` | `/de/reparatur/br-600-leistungsverlust/` |
| 14 | HS 45 | `/reparatie/hs-45-start-niet/` | `/de/reparatur/hs-45-springt-nicht-an/` |
| 15 | TS 410 | `/reparatie/ts-410-start-niet/` | `/de/reparatur/ts-410-springt-nicht-an/` |

---

## 2. Interactieve Begeleide Diagnosehulp (NL & DE)

De centrale storingszoeker (`src/components/RepairFinderTemplate.js`) is uitgebreid met **Begeleide diagnosehulp / Geführte Diagnosehilfe** (`data-guided-triage="wave9c"`), volledig gebouwd op de bestaande `RepairSymptomIntelligence` en `RepairToPartsIntelligence`:

- **Aandrijvingsbewust**:
  - **Benzinemodellen**: gerichte controlevragen over motorrotatie (`cranking`), brandstofversheid (`1:50` / MotoMix), bougiestaat (`nat`, `kurkdroog`, `geen vonk`), luchtfilter en bijkomende symptomen.
  - **Accumodellen** (zoals `HSA 45`): aangepaste accuvragen (`batteryCharge`, `contacts`, `ledStatus`), zonder verwarrende benzine- of bougievragen.
- **Veiligheid & geen overclaim**: antwoorden rangschikken uitsluitend bestaande gedocumenteerde storingsprofielen en tonen expliciet *"Voorlopige prioritering op basis van uw antwoorden — geen definitieve werkplaatsdiagnose."* / *"Vorläufige Priorisierung anhand Ihrer Angaben — keine endgültige Werkstattdiagnose."* Bij onvoldoende invoer blijft de status `needs-input` / `insufficient-evidence`.
- **Directe kooproute-herstel**: symptoomkaarten in `RepairFinderTemplate.js` gebruiken nu rechtstreeks de volledige geverifieerde aanbiedingen (i.p.v. tweede filtering op gestripte velden), waardoor op mobiel directe Amazon/eBay-koopknoppen op `/storingen/?model=ms-261` en `/de/stoerungen/?modell=044` zichtbaar zijn.

---

## 3. Financiële Correctheid & Veilige Omzetimport

In `src/analytics/PartnerRevenueLedger.js` en `src/analytics/AmazonAssociatesReport.js` zijn de resterende periode- en vensterintegriteitsrisico's verholpen:

1. **Blokkering van gedeeltelijk overlappende aggregaten**: een bestaand periodeaggregaat (`1–30 nov`) kan niet langer stilzwijgend worden gewist door een deels overlappend rapport (`25 nov–10 dec`), zodat gegevens van `1–24 nov` behouden blijven (`PARTIAL_PERIOD_OVERLAP_BLOCKED`, HTTP `400` bij commit, `blocked: true` en rode conflictmelding in `AdminRevenueImportTemplate.js`).
2. **Strikte vervangingsvoorwaarden**: vervanging vindt alleen plaats bij volledige dekking van de bestaande periode (`incoming.start <= existing.start && incoming.end >= existing.end`) binnen dezelfde provider/marketplace/scope, of wanneer inkomende dagdetails álle kalenderdagen van het aggregaat dekken (`enumerateIsoDatesBetween`).
3. **Detail-vs-aggregaat dubbeltelling geblokkeerd**: `DETAIL_VS_AGGREGATE_OVERLAP_BLOCKED` en `AGGREGATE_VS_DETAIL_OVERLAP_BLOCKED` voorkomen dubbeltelling tussen transactie-/dagregels en periodeaggregaten.
4. **Eerlijke 24u / 7d / 28d / 90d tijdvakken zonder pro-rata gissingen**: meerdaagse aggregaten worden nooit kunstmatig over losse dagen verdeeld. Wanneer een aggregaat een korter tijdvak overschrijdt zonder exacte transacties binnen dat venster, rapporteert `summarizeCommissionLedger` expliciet `UNKNOWN_SPANNING_AGGREGATE` met `confirmed_commission_eur: null` ("Onbekend") in plaats van €0, en vult `incomplete_windows`.
5. **Kolomherkenning `Start Date` / `End Date`**: `AmazonAssociatesReport.js` en `PartnerRevenueLedger.js` lezen nu ook rijgebonden `Start Date` / `End Date` periodekolommen correct uit.
6. **Praktische beheerhandleiding op `/admin/revenue-import/`**: eenmalige Render-instructies voor `ADMIN_AUDIT_KEY` (Render Dashboard → Environment → Save Changes + `/var/data`) en stapsgewijze Amazon Associates / eBay EPN CSV-export/import staan direct in het beveiligde beheerpaneel zonder publieke datablootstelling.

---

## 4. Kennisbank & GSC-context

- **Kennisbank**: in deze sandbox zonder Windows-koppeling rapporteert `wave8i_knowledge_recovery.mjs` nog steeds fail-closed `ACCESS_UNAVAILABLE (WINDOWS_PATH_NOT_MOUNTED)` met verwijzing naar `gel2701/stihl-knowledge-bank-derived`. In GitHub Actions wordt de cloudkennisbank geverifieerd via `KNOWLEDGE_BANK_DEPLOY_KEY` zonder archieven of geheimen in de repository op te slaan. Er zijn geen onnodige archief-herextracties uitgevoerd.
- **GSC-gegevens**: Wave 9C bouwt voort op de reeds opgehaalde Search Console-steekproef (o.a. NL `MS 261`, `MS 200 T`, `MS 201 T`, `FS 310`, `029`, `HSA 45` en DE `044`, `066`, `MS 341`, `024`, `MS 230`, `MS 260`). Er is geen nieuw verkeer of conversiestijging gefingeerd; effectmeting volgt zodra Google de nieuwe `/reparatie/*` en `/de/reparatur/*`-URL's heeft gecrawld en geïndexeerd.

---

## 5. Lokale Verificatie, Mobiele Performance & Autonome eBay-engine

- **Contract- & Regressietests (allemaal groen)**:
  - `npm run test:gate` — PASS
  - `tests/wave9c_repair_authority.test.js` — **4/4 PASS** (alle 15 NL + DE reparatiegidsen, hreflang, NL/DE koopknoppen, sitemaps, benzine vs accu diagnosehulp, partiële periode-overlap blokkering, detail/aggregaat-isolatie, `UNKNOWN_SPANNING_AGGREGATE` `null`-omzet, HTTP 200/301/404 en Admin UI/API blokkering)
  - `tests/wave9b_visibility_revenue.test.js` — **5/5 PASS**
  - `tests/wave9a_growth_conversion_revenue.test.js` — **PASS**
  - `tests/de6_international_seo.test.js` — **PASS** (inclusief alle 15 `/de/reparatur/*` sitemap-URL's)
  - `tests/de_international_parity.test.js` — **8/8 PASS**
  - `tests/de18_german_conversion.test.js` — **PASS**
- **Mobiele Playwright E2E (390×844 viewport, headless Chromium)**:
  - `tests/e2e/wave9c_repair_authority.spec.js` & `tests/e2e/wave9b_repair_seo.spec.js` — **6/6 PASS** in 17,4s.
- **Mobiele Performance-audit (`390×844` gemeten op lokale Node/Playwright-server)**:
  - `/reparatie/ms-261-start-niet/`: FCP **216 ms**, LCP **232 ms**, CLS **0**, INP-probe **0,8 ms**, mobiele laadtijd **631 ms**, `overflow_x: false`, JS-transfer **15,2 kB**, 3 directe koopknoppen.
  - `/de/reparatur/044-springt-nicht-an/`: FCP **232 ms**, LCP **240 ms**, CLS **0**, INP-probe **0,8 ms**, mobiele laadtijd **644 ms**, `overflow_x: false`, JS-transfer **15,2 kB**.
  - `/storingen/?model=ms-261`: LCP **900 ms**, CLS **0**, `overflow_x: false`, **12** koopknoppen zichtbaar.
  - `/de/stoerungen/?modell=044`: LCP **296 ms**, CLS **0**, `overflow_x: false`, **9** koopknoppen zichtbaar.
  - *Opmerking*: dit zijn reproduceerbare lokale browsermetingen (geen CrUX-velddata van echte gebruikers).
- **Autonome eBay-engine (`dual-market-expansion.yml`)**:
  - Laatste run op `main`: `workflow_dispatch` #49167456373 op `2026-12-13T21:39:56Z` (`success`, 8m0s). De eerstvolgende reguliere geplande dagrun staat gepland voor `08:30 UTC` (`30 8 * * *`) op 14 december 2026. De workflow is ongemoeid gelaten en er zijn geen extra handmatige batches gedraaid.

---

## 6. CI, Merge & Productievalidatie

Wordt direct aangevuld met PR-nummer, GitHub Actions CI-resultaat en live productiecontrole op `https://www.stihldecoder.nl/`.
