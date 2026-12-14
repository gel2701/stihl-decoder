# Wave 9A — Organic Traffic, Conversion & Revenue Growth Report

**Datum:** 2026-12-13
**Uitgangssituatie (Wave 8O):** 507 modellen (504 indexeerbaar per taal), 18.480 canonieke onderdelen, 181.394 modelfitments, 7.544 NL koopbare onderdelen, 3.671 DE koopbare onderdelen, 13.567 ACTIVE eBay-aanbiedingen, 3.446 ACTIVE Amazon-aanbiedingen, 17.013 totale ACTIVE-aanbiedingen, 4.369 NL sitemap-URL's en 3.055 DE sitemap-URL's.

---

## 1. Google Search Console Intelligence & Beperkingen

- **Live GSC API-autorisatie:** `BLOCKED_NO_CREDENTIALS` — in de runtime zijn geen `GSC_SERVICE_ACCOUNT_JSON` / OAuth-secrets aanwezig. Er zijn geen zoekvolumes, verkeerscijfers of indexatieaantallen verzonnen.
- **Gebruikte betrouwbare data:**
  - `data/gsc/gsc_export_2026-11-02_2026-11-29.json` (`sc-domain:stihldecoder.nl`: **4.002 vertoningen**, **143 klikken**, **CTR 3,57%**, gem. positie **7,82**, **318 zichtbare zoekopdrachten** met **1.090 vertoningen / 14 klikken**).
  - Eigenaarsmeldingen in `src/seo/OwnerGscReports.js` (2026-12-08 en 2026-12-10), inclusief eerste Duitse indexatie (`/de/` en `/de/kettingzagen/ms-261/ersatzteile/`).
- **Exacte beperkingen zonder live GSC API:**
  - Afzonderlijke live 7/28/90-daagse API-periodes, landen-splitsing NL vs DE op queryniveau, apparaatsplitsing en exacte URL-weergave per zoekopdracht (kannibalisatie) zijn pas beschikbaar zodra GSC OAuth/Service Account credentials zijn geconfigureerd (`scripts/phase104c_gsc_sync.mjs` is reeds uitgebreid met `last90`/`previous90`, land- en apparaatdimensies).
- **Kansenanalyse op gemeten data (`reports/wave9a_gsc_priority25.json`):**
  - **257 zoekopdrachten op posities 4–20** (`src/seo/KeywordIntelligence.js`: `positions_4_20`).
  - **Top 25 geselecteerde commerciële landingspagina's** (o.a. `/kettingzagen/ms-210/`, `/onderdeelnummer/`, `/kettingzagen/ms-440/`, `/kettingzagen/ms-261/`, `/kettingzagen/ms-201-t/`, `/bladblazers/br-600/`, `/bladblazers/bg-86/onderdelen/`, `/kettingzagen/ms-200/`, `/kettingzagen/ms-362/`, `/kettingzagen/ms-880/`, `/bladblazers/br-500/`, `/kettingzagen/ms-461/`, `/onderdelen/`, `/bosmaaiers/fs-80/`, `/kettingzagen/ms-170/`, `/bladblazers/br-600/onderdelen/`, `/kettingzagen/ms-200-t/`, `/kettingzagen/ms-181/`, `/`, `/bosmaaiers/fs-100/`, `/kettingzagen/ms-390/`, `/kettingzagen/ms-250/`, `/kettingzagen/msa-120/`, `/bladblazers/br-800/`, `/bladblazers/bg-86/`).

---

## 2. Gerealiseerde SEO-, Conversie- & Repair Intelligence-verbeteringen (NL + DE)

### A. High-Intent SEO & Structured Data
- **`src/seo/ModelSeoProfile.js`**: aangescherpte metabeschrijvingen (120–165 tekens) met nadruk op onderdelenaantallen, tekeningposities, werkplaatswaarden en koopopties; extra FAQ over storingen/onderhoud op modellen met onderdelen of specificaties; behoud van strikte grens bij `!hasParts` (geen `"Onderdelen"` op `MS 201 TC-M`).
- **`src/components/StructuredData.js` & `src/components/ModelPageTemplate.js`**: `seoProfile.faqs` worden nu direct meegegeven aan `buildStructuredData({ faqItems })`, zodat `FAQPage` JSON-LD volledig overeenkomt met de zichtbare FAQ's op elke NL modelpagina.
- **`src/components/de/GermanPages.js`**: Duitse model-meta (`buildGermanModelMeta`) aangescherpt met leverstatus DE + reparatiewaarden; zichtbare onderhouds-/onderdelen-FAQ gesynchroniseerd met `FAQPage` JSON-LD.
- **`src/components/PartDetailPageTemplate.js`**: zichtbaar FAQ-blok (`#onderdeel-faq`) en bijbehorende `FAQPage` JSON-LD toegevoegd voor indexeerbare onderdeelpagina's.
- **`server.js` (`/onderdeelnummer/` hub)**: verouderd aantal `17.082` gecorrigeerd naar `18.480 canonieke STIHL onderdelen`, direct zoekformulier (`<form action="/onderdelen/">`) bovenaan geplaatst en interne links geüpdatet naar GSC-prioriteitsmodellen (`ms-210`, `ms-261`, `ms-440`, `br-600`, `bg-86`, `ms-200`, `ms-170`, `fs-55`).

### B. Commerciële Conversieoptimalisatie
- **NL Directe koopmogelijkheden op modelpagina's (`src/components/ModelPageTemplate.js`)**: begrensde NL-koopstrook (`collectNlBuyableParts`, max 60 gescand / 6 directe kooponderdelen via `getPartAffiliateOffers(..., { market: 'NL' })` en `MarketContext`) direct onder de onderdelenbanner geplaatst, waardoor op `/kettingzagen/ms-261/` in één oogopslag **14 directe affiliate-koopknoppen** zichtbaar zijn op mobiel (vóórheen 0 op de modelpagina zelf).
- **Duidelijk productonderscheid & verzendbewijs (NL + DE)**: gedeelde herkomstbadges via `getPartOriginBadge()` (`Origineel STIHL` / `Original STIHL`, `Passend alternatief` / `Passende Alternative`, `Complete onderhoudsset` / `Komplettes Wartungsset`) toegevoegd aan zowel NL als DE model-koopblokken en aan de `Snel bestellen`-balk op onderdeelpagina's, mét expliciete landspecifieke verzendstatus (`Verzending NL bevestigd` / `Lieferstatus DE geprüft`).

### C. Repair Intelligence (Symptoom → Mogelijke Oorzaken → Onderdelen)
- **`src/RepairSymptomIntelligence.js`**: nieuw gedeeld diagnostisch systeem (`buildRepairSymptomDiagnostics` + `renderRepairSymptomSectionHtml`) voor zowel `nl-NL` als `de-DE`.
- Koppelt veelvoorkomende symptomen (*Machine start niet / Gerät startet nicht*, *Slaat stationair af*, *Verlies van vermogen*, *Carburateur*, *Trekstarter*, *Ontsteking*, *Luchtfilter*, *Kettingsmering*, *Regulier onderhoud*) rechtstreeks aan:
  - expliciet als **mogelijke oorzaken** gelabelde controlepunten (geen definitieve diagnose),
  - veilige inspectiepunten,
  - werkelijk gedocumenteerde werkplaatsspecificaties uit de kennisbank,
  - bewezen onderdeelnummers, officiële Service Kits en directe marktplaats-koopknoppen.
- **Veiligheidswaarborgen**: accu- en elektromodellen krijgen geen benzine-/carburateur-/bougie-/trekstarteradviezen; bladblazers en bosmaaiers krijgen geen kettingsmeringsadvies; Duitse pagina's bevatten nul Nederlandse lekkages.

---

## 3. Nederlandse & Duitse Gelijkwaardigheid (1 Database, 1 Engine)

- Eén gedeelde database (`507` modellen, `18.480` onderdelen, `181.394` fitments), één symptoom- en reparatie-engine (`RepairSymptomIntelligence.js` + `RepairToPartsIntelligence.js`) en één marktgescheiden affiliate-engine (`MarketContext.js` + `IntelligentPartsSearchEngine.js`).
- Alle Wave 9A-verbeteringen (herkomstbadges, symptoomkaarten, FAQ-synchronisatie en paginaview-telemetrie voor onderdelenoverzichten en paspoorthubs) werken symmetrisch op `/` (NL) en `/de/` (DE), met behoud van `hreflang`, canonicals, NL/DE sitemaps en gescheiden affiliate-tags (`srihldecoder2-21` vs `srihldecode00-21`).

---

## 4. Revenue & Conversion Dashboard en Veilige CSV-Import

- **`src/analytics/PartnerRevenueLedger.js` & `scripts/import_commission_report.mjs`**: veilige parser en SHA-256 gededupliceerde ledger voor officiële **Amazon Associates**- en **eBay Partner Network (EPN)** CSV-rapportages. Voorkomt dubbele omzetregistratie bij overlappende exports.
- **`src/components/AnalyticsTracker.js` & `server.js`**:
  - Tijdvakken **`24 uur`**, **`7 dagen`**, **`28 dagen`** en **`90 dagen`** (`LIMIT 100000` SQLite-query).
  - Nieuwe paginaview-events op `/<cat>/<slug>/onderdelen/`, `/de/<cat>/<slug>/ersatzteile/` (`MODEL_PARTS_PAGE_VIEW` — lost de eerdere `views: 0, clicks: 6`-blinde vlek op) en op `/stihl-paspoort/` + `/de/maschinenpass/` (`PASSPORT_VIEW`).
  - Uitgesplitst overzicht per paginatype (`by_page_type`), per model (`by_model_ctr`), Amazon vs eBay, directe klikken vs zoeklink-kliks, taalversie vs bezoekersland, Machinepaspoort-funnel en expliciete status `NOT_MEASURED_NO_LIVE_ANALYTICS_SESSIONS` voor organische sessies.
- **`src/components/DatabaseMonitorTemplate.js`**: nieuw `#revenue-conversion-dashboard` waarin ontbrekende verkopen, commissies en omzet per 1.000 bezoekers altijd eerlijk als **`Onbekend`** worden weergegeven (nooit `€0`, nooit gelijkgeschakeld aan uitgaande kliks).

---

## 5. Kennisbank, Resterende 3 Modellen & Autonome Engine

- **Gedeelde Kennisbank (`scripts/wave8i_knowledge_recovery.mjs`)**: status `ACCESS_UNAVAILABLE (WINDOWS_PATH_NOT_MOUNTED)` — vereiste locatie `C:\Users\GelliusSnippe\.agents\stihl-knowledge-bank`. Geen herextractie uitgevoerd.
- **3 niet-indexeerbare modellen (`fs-410-c-m`, `fs-490-c-m`, `ms-261-c-m`)**: alle drie staan op `EVIDENCE_STORE_LINKED` met `OFFICIAL_MANUFACTURER_THIRD_PARTY_HOSTED`; geen aanvullend lokaal primair bronbewijs beschikbaar, dus conform de contractregels (`tests/wave8n_autonomous_growth.test.js`) bewust buiten de index gehouden (`507 - 3 = 504`).
- **Autonome dagelijkse eBay-workflow (`dual-market-expansion.yml`)**: recentste geplande run `49167456373` is succesvol afgerond in 8m00s (PR `#367` automatisch gemerged naar `main`). De eerdere eenmalige GitHub GraphQL HTTP 502 op `gh pr create` (run `49166515103`) was reeds verholpen in commit `57a3fe2`.

---

## 6. Performanceverbetering (Voor- en Nameting Mobiel Chrome)

Gemeten met Playwright + Headless Google Chrome (`390×844` mobiele viewport) tegen lokale productieserver **vóór** vs **ná** verwijdering van het render-blokkerende `<script src="https://cdn.tailwindcss.com"></script>` uit alle 9 SSR-templates (`AuthorityPagesTemplate`, `CategoryPageTemplate`, `ComparisonPageTemplate`, `DatabaseMonitorTemplate`, `GuidePageTemplate`, `IntentPageTemplate`, `InternalQualityDashboardTemplate`, `ModelPageTemplate`, `PrivacyPolicyTemplate`) + opschoning `SecurityHeaders.js` + herbouw `css/tailwind.css` via `npm run build:css`:

| Route | Voor: FCP / LCP | Na: FCP / LCP | Voor: Mobiele Load | Na: Mobiele Load | JS-requests | CLS | Directe Koopknoppen |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `/` | 512 / 532 ms | **312 / 312 ms** (-41% LCP) | 1.093 ms | **892 ms** | 4 → 4 | 0 | 0 → 0 |
| `/kettingzagen/ms-261/` | 2.080 / 2.080 ms | **1.212 / 1.212 ms** (-42% LCP) | 2.840 ms | **1.747 ms** (-38%) | 4 → **2** | 0 | **0 → 14** |
| `/de/kettingzagen/ms-261/` | 348 / 360 ms | **340 / 340 ms** | 906 ms | **847 ms** | 2 → 2 | 0 | 18 → 18 |

*Alle routes hebben `overflow_x: false`, `CLS: 0`, `failed_local_assets: []`.*

---

## 7. Gerealiseerde Verbeteringen vs. Effecten op Termijn

- **Direct gerealiseerd & geverifieerd:** High-intent SEO-titels/meta's/FAQ's + FAQPage JSON-LD voor Top 25 en model/onderdeelpagina's, NL directe koopblok + herkomst- en verzendbadges op modelpagina's, symptoom-naar-onderdeel Repair Intelligence (NL + DE), volledige route-telemetrie (`MODEL_PARTS_PAGE_VIEW` & `PASSPORT_VIEW`), dedupliceerbare Amazon/EPN CSV-ledger + uitgebreid Revenue Dashboard, en -42% mobiele LCP door verwijdering van Tailwind CDN JIT.
- **Meetbaar zodra voldoende nieuw organisch verkeer en officiële rapportages binnenkomen:** Stijging van posities 4–20 naar top 3, hogere Google-CTR op de 25 prioriteitspagina's, stijging van CTR per model en paginatype (o.a. model-onderdelenroutes vanaf nulmeting), en daadwerkelijke bevestigde verkopen / commissies / RPM na CSV-import of API-koppeling.
