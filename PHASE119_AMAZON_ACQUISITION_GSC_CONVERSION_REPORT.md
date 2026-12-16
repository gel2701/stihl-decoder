# Fase 119 — Amazon Product Acquisition, GSC Priorities & Affiliate Conversion Tracking

- **Datum:** 2026-12-16
- **Productie:** https://www.stihldecoder.nl
- **PR:** [#418](https://github.com/gel2701/stihl-decoder/pull/418)
- **Productiecommit:** `967652392c4451461a41943fee523a62077746f7` (squash-merge van `f17576574387d0ece306fc86196107d39b4b0c28`)
- **Vorige productiecommit:** `0717d74cfd382f5e4b8be063a6b2993b7b8c1f5f`
- **Productie gedeployed:** 2026-12-16T20:22:56.471Z
- **CI:** groen — `quality-gate`, 6/6 contract-shards, `node-contract-tests`, `trust-audit`, `browser-e2e`

## Samenvatting

Fase 119 heeft drie resultaten opgeleverd:

1. **GSC-prioritering op gemeten data:** 1.689 onderdelen zonder directe kooplink hebben aantoonbare vraag in de beschikbare GSC-export. Daarvan is een reproduceerbare top 500 gemaakt met een expliciete bonus voor het ontbreken van een kooplink. De export bevat 28 dagen (2026-11-02 t/m 2026-11-29); een 90-dagenvergelijking en landingspagina-sessies zijn niet gemeten en niet verzonnen.
2. **Acquisitie eerlijk gerapporteerd:** in productie is alleen het bestaande archief (`EVIDENCE_ARCHIVE`, bron B) beschikbaar. Alle vier de prioriteitsonderdelen die in het archief voorkomen staan op `NEEDS_EVIDENCE` of `REJECTED`; er zijn **0 nieuwe ASIN's**, **0 nieuwe koppelingen** en **0 nieuwe ACTIVE aanbiedingen**. SiteStripe-batch, leveranciersfeed, bestaande-linksbestand en Creators API zijn niet geconfigureerd of niet toegelaten. Er is geen scraping en er zijn geen ASIN's verzonnen.
3. **Affiliateklikmeting en dashboard operationeel:** de bestaande `/api/affiliate/track`-route en consent/beacon-flow zijn uitgebreid met de acht niet-persoonlijke `affiliate_click`-velden. De nieuwe meting is in productie bevestigd met een uitgesloten testklik; echte klikcijfers bleven ongewijzigd. Het bestaande beveiligde dashboard toont nu klikken vandaag/7d/30d, provider/marketplace, plaatsing, top onderdelen/modellen, GSC-kansen zonder kooplink en een expliciete scheiding tussen bezoeken, kliks, verkopen en commissie.

## Verplichte meetpunttabel

| Meetpunt | Resultaat |
|---|---|
| GSC-data beschikbaar | **Ja** — bestaande export `data/gsc/gsc_export_2026-11-02_2026-11-29.json`; live GSC API niet geautoriseerd (`NOT_AUTHORIZED_NO_CREDENTIALS`) |
| GSC-periode | **2026-11-02 t/m 2026-11-29** (28 dagen); 90-dagenvergelijking `NOT_MEASURED_ONLY_ONE_28_DAY_EXPORT_AVAILABLE`; landingspagina's `NOT_MEASURED_EXPORT_HAS_QUERY_DIMENSION_ONLY` |
| GSC-prioriteitsonderdelen | **500** (limiet bereikt; dekt alle 58 gemeten families met fitments) |
| Ongedekte onderdelen met aantoonbare zoekvraag | **1.689** |
| Geautoriseerde productbronnen | **1** beschikbaar in productie: alleen `EVIDENCE_ARCHIVE` (bron B); **0** nieuwe geconfigureerde bronnen |
| Nieuwe unieke ASIN's | **0** |
| Nieuwe onderdeel-ASIN-koppelingen | **0** |
| Nieuwe technische matches | **0** |
| Nieuwe ACTIVE Amazon.nl | **0** |
| Nieuwe ACTIVE Amazon.de | **0** |
| Nieuwe unieke Amazon-onderdelen | **0** |
| Nieuwe eerste koopmogelijkheden | **0** |
| Nieuwe GSC-modeldekking | **63 gemeten modelfamilies, 58 met fitments**; per model zie de tabel in sectie 2; geen nieuwe kooplinks geactiveerd |
| Affiliateklikmeting operationeel | **Ja** — productietestklik op `/api/affiliate/track` opgeslagen en als automatiseringsverkeer uitgesloten; dashboard en `affiliate_overview` live |
| Echte testklikken geregistreerd | **1** nieuwe productievalidatie-testklik (HeadlessChrome); totaal **2** test-/automatiseringskliks uitgesloten; **0** echte kliks toegevoegd |
| Amazon.nl-klikken | **2.820** echte first-party `affiliate_click`-events (alle gemeten historie); recente 7d-samenvatting: 11 |
| Amazon.de-klikken | **32** (alle gemeten historie); recente 7d-samenvatting: 15 |
| eBay-klikken | **26** (alle gemeten historie); recente 7d-samenvatting: 14 |
| Primaire versus alternatieve klikken | **2.878 primair / 0 alternatief / 0 listing** over alle bestaande echte events; nieuwe placementvelden zijn actief op alle nieuwe kliks |
| Bestaande ACTIVE behouden | **Ja** — 3.596 Amazon-aanbiedingen, 2.180 unieke Amazon-onderdelen, 7.546 gecombineerde unieke onderdelen; overlay afgekeurd 0 |
| Scheduler operationeel | **Ja** — niet gepauzeerd, geen kill-switch, laatste cyclus 2026-12-16T20:15:21.195Z; queue 9.023, READY 0 |
| CI-status | **Groen** — `quality-gate`, `node-contract-shard (1/6 t/m 6/6)`, `node-contract-tests`, `trust-audit`, `browser-e2e` allemaal `success` |
| PR-nummer | **#418** |
| Productiecommit | **967652392c4451461a41943fee523a62077746f7** |
| Resterende externe blokkades | Zie sectie 8: geen live GSC-toegang; geen SiteStripe-batch, leveranciersfeed of bestaande-linksbestand; Creators API-credentials en toelatingsvoorwaarden ontbreken; geen officiële verkoop-/commissierapportage |

## 1. Productie, nulmeting en behoud van bestaande dekking

De nulmeting is opgeslagen in `output/phase119/` en de productiecontrole na deployment in `output/phase119/production_validation.json`. De productiecommit is bevestigd via `/api/version`.

| KPI | Voor | Na |
|---|---:|---:|
| Canonieke STIHL-onderdelen | 18.480 | 18.480 |
| Model-onderdeelfitments | 181.394 | 181.394 |
| Amazon ACTIVE-aanbiedingen | 3.596 | 3.596 |
| Unieke onderdelen met Amazon-link | 2.180 | 2.180 |
| Unieke onderdelen met Amazon- of eBay-kooplink | 7.546 | 7.546 |
| Unieke onderdelen zonder directe kooplink | 10.934 | 10.934 |
| Overlay afgekeurd | 0 | 0 |

De publieke endpoints `/api/database-monitor/coverage.json` en `/api/database-monitor/buyable-parts.json` geven na deployment exact dezelfde ACTIVE-set. De scheduler draait door: `paused: false`, `killed: false`, queue 9.023 met `READY_FOR_ACTIVATION: 0`, `new_active_today: 0`. De bestaande route A/B/C, Two-Gate, HistoricalMismatches, GTIN-validatie, merkherkomst, OEM/aftermarket, marketplace- en verzendregels en kill-switches zijn niet aangepast.

## 2. GSC-prioritering

### 2.1 Databeschikbaarheid en beperkingen

Er is geen live GSC-toegang in deze omgeving (`GSC_ACCESS_TOKEN`/service-account/OAuth-refresh-token ontbreken). Wel beschikbaar is de bestaande gemeten export `data/gsc/gsc_export_2026-11-02_2026-11-29.json` met query-dimensie. De export bevat 318 queries en property-totalen van 4.002 vertoningen en 143 klikken; 305 rijen met geldige meetwaarden zijn gebruikt en 298 queries zijn gemapt. De export bevat **geen** landingspagina-dimensie en beslaat **28 dagen**, daarom zijn 90-dagenvergelijking, zoekgroei en landingspagina-sessies expliciet als niet gemeten vastgelegd. Er zijn geen zoekvolumes, posities of GSC-cijfers geschat of aangevuld.

De koppeling gebruikt alleen bestaande canonieke gegevens:

- exacte onderdeelnummer-query's → canoniek onderdeel (16 queries; 2 onderdeelnummers stonden niet in de catalogus en zijn niet verzonnen);
- modelfamilie-query's → canonieke fitments → onderdelen in die familie;
- GSC-vraag van meerdere families voor één onderdeel wordt gesommeerd;
- onderdelen met een bestaande directe kooplink worden uitgesloten van de prioriteitslijst.

### 2.2 Reproduceerbare score

De pure module `src/seo/GscPriority.js` en het script `scripts/phase119_gsc_priority.mjs` zijn deterministisch. De score (0–100) gebruikt uitsluitend gemeten GSC-rijen en bestaande catalogus-/fitmentinformatie:

| Component | Maximum |
|---|---:|
| Gemeten GSC-vertoningen | 45 |
| Gemeten organische klikken | 20 |
| Gemiddelde positie | 10 |
| Commerciële relevantie | 10 |
| Ontbrekende directe kooplink (eerste koopmogelijkheid) | 10 |
| Beschikbare technische productinformatie | 5 |

Alle 500 kandidaten hebben `has_direct_buy_link: false` en de bonus van 10 punten. De volledige lijst staat in `output/phase119/gsc_priority.json`.

### 2.3 Top 10 prioriteitsonderdelen

| Rang | Onderdeel | Naam | Modelfamilies | GSC-vertoningen | GSC-klikken | Score |
|---:|---|---|---|---:|---:|---:|
| 1 | `11251224200` | Kogel | 021, BG 86, BR 500, BR 550 … | 439 | 4 | 95.87 |
| 2 | `11201226600` | Kraagschroef | 017, 021, 070, BR 500 … | 437 | 4 | 94.37 |
| 3 | `11141227400` | Schroef | 017, 021, 026, 051 … | 381 | 3 | 84.20 |
| 4 | `00009890814` | Doorvoertule | MS 200, MS 210, MS 230, MS 250 … | 364 | 3 | 82.51 |
| 5 | `92910210121` | Sluitring DIN 125-A5,3 | 021, FS 300, FS 80, HS 80 … | 246 | 3 | 70.67 |
| 6 | `11231229000` | Borgclip (E-clip) | 017, 021, MS 210, MS 230 … | 298 | 2 | 70.65 |
| 7 | `11291223001` | Veer | BG 86, MS 210, MS 230, MS 250 … | 244 | 3 | 69.31 |
| 8 | `11291212701` | Dop | MS 200, MS 210, MS 230, MS 250 | 212 | 3 | 67.20 |
| 9 | `11291226802` | L-stelschroef (stationair) | MS 200, MS 210, MS 230, MS 250 | 212 | 3 | 66.20 |
| 10 | `00001227101` | Schroef | BG 86, FS 460, FS 80, HT 75 … | 276 | 1 | 63.41 |

### 2.4 Nieuwe GSC-modeldekking per model

De onderstaande 63 families zijn gemeten in de export. 58 families hebben canonical fitments; voor die families is het aantal onderdelen zonder kooplink en het aantal daarvan in de top 500 zichtbaar. Families met 0/0 hebben geen relevante ongedekte fitments in deze dataset.

| Modelfamilie | GSC-query's | Vertoningen | Klikken | Gem. positie | Onderdelen zonder kooplink in familie | Geprioriteerd in top 500 |
|---|---:|---:|---:|---:|---:|---:|
| MS 210 | 13 | 126 | 1 | 7.97 | 42 | 42 |
| MS 440 | 10 | 111 | 0 | 9.25 | 39 | 39 |
| BR 600 | 14 | 89 | 0 | 14.45 | 62 | 62 |
| MS 200 | 16 | 75 | 1 | 7.97 | 44 | 44 |
| MS 261 | 19 | 62 | 0 | 14.76 | 92 | 92 |
| BG 86 | 12 | 58 | 1 | 6.21 | 37 | 37 |
| MS 201 | 22 | 58 | 0 | 10.17 | 81 | 81 |
| MS 362 | 8 | 47 | 0 | 11.77 | 109 | 30 |
| MS 880 | 10 | 35 | 0 | 7.51 | 69 | 6 |
| BR 500 | 4 | 31 | 0 | 9.19 | 68 | 54 |
| MS 461 | 4 | 27 | 0 | 10.52 | 44 | 30 |
| MS 170 | 10 | 22 | 0 | 13.32 | 45 | 20 |
| FS 80 | 7 | 18 | 0 | 10.00 | 64 | 36 |
| MS 390 | 3 | 12 | 0 | 8.50 | 20 | 16 |
| BR 800 | 5 | 11 | 0 | 7.36 | 56 | 33 |
| FS 100 | 4 | 11 | 0 | 6.55 | 43 | 35 |
| FS 90 | 5 | 9 | 0 | 15.22 | 81 | 47 |
| MS 181 | 6 | 9 | 0 | 10.33 | 45 | 14 |
| MS 250 | 5 | 9 | 1 | 9.67 | 38 | 38 |
| MS 361 | 2 | 6 | 0 | 8.67 | 38 | 15 |
| MSA 120 | 4 | 6 | 0 | 9.17 | 16 | 0 |
| SR 420 | 3 | 6 | 0 | 6.67 | 69 | 6 |
| FS 300 | 3 | 5 | 0 | 6.00 | 59 | 20 |
| BG 72 | 3 | 4 | 0 | 3.25 | 18 | 4 |
| HS 202 | 2 | 3 | 0 | 2.00 | 3 | 1 |
| HSE 81 | 2 | 3 | 0 | 6.33 | 61 | 2 |
| HT 75 | 1 | 3 | 0 | 3.67 | 77 | 18 |
| MS 150 | 3 | 3 | 0 | 8.00 | 66 | 9 |
| 017 | 2 | 2 | 0 | 15.00 | 27 | 11 |
| 051 | 1 | 2 | 0 | 7.00 | 31 | 4 |
| BT 45 | 2 | 2 | 0 | 9.00 | 59 | 3 |
| FS 106 | 2 | 2 | 1 | 3.50 | 37 | 37 |
| FS 66 | 1 | 2 | 0 | 3.00 | 16 | 16 |
| MS 172 | 1 | 2 | 0 | 8.50 | 50 | 4 |
| MS 230 | 1 | 2 | 0 | 9.50 | 37 | 37 |
| MS 340 | 2 | 2 | 0 | 4.00 | 24 | 9 |
| SH 86 | 1 | 2 | 0 | 12.50 | 32 | 29 |
| 021 | 1 | 1 | 0 | 6.00 | 21 | 20 |
| 026 | 1 | 1 | 0 | 1.00 | 31 | 13 |
| 070 | 1 | 1 | 0 | 7.00 | 85 | 6 |
| BG 58 | 1 | 1 | 0 | 6.00 | 0 | 0 |
| BR 550 | 1 | 1 | 0 | 4.00 | 50 | 46 |
| BR 900 | 1 | 1 | 0 | 9.00 | 0 | 0 |
| BT 130 | 1 | 1 | 0 | 4.00 | 72 | 17 |
| FS 25 | 1 | 1 | 0 | 7.00 | 40 | 13 |
| FS 36 | 1 | 1 | 0 | 5.00 | 20 | 11 |
| FS 460 | 1 | 1 | 0 | 5.00 | 116 | 80 |
| FS 72 | 1 | 1 | 0 | 10.00 | 26 | 15 |
| HL 45 | 1 | 1 | 0 | 1.00 | 49 | 12 |
| HS 452 | 1 | 1 | 0 | 5.00 | 1 | 0 |
| HS 80 | 1 | 1 | 0 | 18.00 | 51 | 15 |
| HS 81 | 1 | 1 | 0 | 5.00 | 69 | 10 |
| HSA 85 | 1 | 1 | 0 | 3.00 | 3 | 0 |
| KM 111 | 1 | 1 | 0 | 9.00 | 56 | 27 |
| MS 120 | 1 | 1 | 0 | 8.00 | 0 | 0 |
| MS 180 | 1 | 1 | 0 | 13.00 | 50 | 19 |
| MS 211 | 1 | 1 | 0 | 10.00 | 48 | 18 |
| MS 260 | 1 | 1 | 0 | 4.00 | 39 | 18 |
| MS 290 | 1 | 1 | 0 | 8.00 | 24 | 20 |
| MS 460 | 1 | 1 | 0 | 3.00 | 36 | 29 |
| SP 200 | 1 | 1 | 1 | 2.00 | 0 | 0 |
| SP 471 | 1 | 1 | 0 | 7.00 | 0 | 0 |
| TSA 230 | 1 | 1 | 0 | 5.00 | 39 | 0 |

## 3. Acquisitie via bestaande bronnen

Er is geen nieuwe acquisitie-engine gebouwd en de 9.023 reeds verwerkte archiefkandidaten zijn niet opnieuw doorgelicht. De bestaande `AmazonContinuousSources` is gebruikt voor de bronstatus.

| Bron | Status in productie | Reden | Nodig voor nieuwe ASIN's |
|---|---|---|---|
| A — SiteStripe-invoer | `SOURCE_UNAVAILABLE` | `SITESTRIPE_BATCH_NOT_CONFIGURED` | `AMAZON_SITESTRIPE_BATCH_FILE` of geautoriseerde import via `import-sitestripe` |
| B — Bewijsarchief | `READY` | Al verwerkt in Fase 117; 0 nieuwe ASIN's | Geen nieuwe invoer; levert geen READY-kandidaten |
| C — Amazon Creators API | `SOURCE_UNAVAILABLE` | `MISSING_ENV` | `AMAZON_CREATORS_CLIENT_ID` en `AMAZON_CREATORS_CLIENT_SECRET`, na toelating per marketplace |
| D — Leveranciersfeed | `SOURCE_UNAVAILABLE` | `SUPPLIER_FEED_NOT_CONFIGURED` | `AMAZON_SUPPLIER_FEED_FILE` met expliciete `usage_rights` en MPN/GTIN-bewijs |
| E — Bestaande productlinks | `SOURCE_UNAVAILABLE` | `EXISTING_LINKS_FILE_NOT_CONFIGURED` | `AMAZON_EXISTING_LINKS_FILE` met bestaande rechtmatige links |

### 3.1 Creators API — actuele officiële voorwaarden

Gecontroleerd op 2026-12-16 via de officiële Amazon Associates-documentatie:

- https://affiliate-program.amazon.com/creatorsapi/docs/en-us/onboarding/register-for-creators-api
- https://affiliate-program.amazon.com/creatorsapi/docs
- https://affiliate-program.amazon.com/creatorsapi/docs/en-us/concepts/api-rates

De voorwaarden zijn: het Associates-account moet definitief zijn geaccepteerd, er zijn minimaal **10 qualifying sales in de afgelopen 30 dagen** nodig, registratie verloopt via Associates Central en credentials worden per marketplace uitgegeven. Een bestaande Associate-tag is alleen onvoldoende. De bron blijft daarom fail-closed.

### 3.2 GSC-prioriteit ∩ archiefkandidaten

Vier archiefrijen raken een onderdeel uit de top 500. Geen daarvan is `READY_FOR_ACTIVATION`.

| Onderdeel | Prioriteitsrang | ASIN | Marketplace | Status | Reden |
|---|---:|---|---|---|---|
| `41470074102` | 478 | `B0FB3X8TB5` | amazon.de | NEEDS_EVIDENCE | TITLE_MISSING_PART_NUMBER_BODY_MENTIONS_PART |
| `42410074100` | 152 | `B0FBMFKFCQ` | amazon.nl | NEEDS_EVIDENCE | TITLE_MISSING_PART_NUMBER_BODY_MENTIONS_PART |
| `42827900301` | 180 | `B0H25NZ4LK` | amazon.de | REJECTED | PROVEN_MISMATCH_DIFFERENT_PART_NUMBER; TITLE_NAMES_42827900303 |
| `42827900301` | 180 | `B0H5BXF7GZ` | amazon.de | NEEDS_EVIDENCE | BRAND_NOT_VERIFIABLE |

Alle vier zijn `NEEDS_EVIDENCE` of `REJECTED`; er is daarom geen `activate-released`-batch uitgevoerd. De bestaande releasegrens van maximaal 15 kandidaten per release, het unieke approval-id en dry-run/apply-contract blijven ongewijzigd. De queue heeft `READY_FOR_ACTIVATION: 0`.

## 4. Affiliateklikmeting

### 4.1 Implementatie

De bestaande meting via `SiteAnalytics.js`, `MarketplaceButtons.js`, de templates en `/api/affiliate/track` is hergebruikt; er is geen tweede analyticsplatform of nieuwe trackingcookie toegevoegd.

Het event `affiliate_click` wordt uitgebreid met precies deze acht niet-persoonlijke velden:

| Parameter | Normalisatie |
|---|---|
| `provider` | `amazon` of `ebay`, afgeleid uit de werkelijke bestemmingshost |
| `marketplace` | `amazon.nl`, `amazon.de`, `amazon.com`, `ebay.nl`, `ebay.de` of `ebay.com` |
| `part_number` | canoniek 11-cijferig nummer of `null` |
| `offer_id` | interne aanbieding-ID, ASIN of eBay-item-ID; afgeleid uit bestaande metadata of bestemmings-URL |
| `placement` | `primary`, `alternative` of `listing`; legacy-plaatsingen worden op dezelfde manier genormaliseerd |
| `product_class` | `OEM`, `aftermarket`, `kit` of `null` als producttype niet aantoonbaar is |
| `page_type` | `part_detail`, `repair` of `search` |
| `model` | aantoonbaar STIHL-model indien bekend, anders `null` |

Bestaande attributievelden (waaronder `offer_type`, `link_type`, `asin_if_known`, `product_verified`, `is_genuine_oem`, `package_class`, `section_context` en `offer_position`) en de serverclassificatie voor Amazon- versus eBay-events blijven intact. Er gaan geen e-mailadressen, namen, IP-adressen of andere identificerende gegevens in de payload of metadata. De meting gebruikt de bestaande consent-cookie, de bestaande debounce van 1.200 ms, `sendBeacon`/`fetch(..., keepalive)` zonder navigatie te blokkeren en faalt open bij analyticsfouten. Zonder consent wordt niets verstuurd.

De bron `src/analytics/AffiliateClickFields.js` normaliseert de acht velden op de server; `AnalyticsTracker.js` whitelist ze voor opslag. De client gebruikt dezelfde regels in `window.stihlAffiliateClickFields` en `window.stihlAffiliateEventParams`. Alle kooplinks in onderdeeldetail, modelonderdelen, zoeken, reparatie-intent, gidsen en de homepage hebben de nieuwe data-attributen en/of inline clickvelden. De cacheversie van `SiteAnalytics.js` is naar `phase119-1` verhoogd.

eBay-aanbiedingen, rankings, tags en activeringslogica zijn niet veranderd; eBay gebruikt alleen dezelfde passieve klikmeting.

### 4.2 Productietestklik

In productie is één synthetische testklik verstuurd naar `/api/affiliate/track` met consent-cookie en een HeadlessChrome-useragent. De server antwoordde `{"success":true,"recorded":true}` en classificeerde de klik als automatisering. Daarna bleef het overzicht ongewijzigd:

- echte kliks: **2.878 → 2.878** (vandaag 2, laatste 7 dagen 40, laatste 30 dagen 90);
- uitgesloten test-/automatiseringskliks: **1 → 2**;
- totale `affiliate_click`-events: 2.879 → 2.880.

Hiermee is bevestigd dat de productieopslag werkt en dat testverkeer de commerciële cijfers niet vervuilt. De echte bestaande klikken zijn niet aangepast.

### 4.3 Bestaande en nieuwe kliks in het overzicht

De nieuwe reader leest alle echte first-party `affiliate_click`-events uit SQLite (zonder `is_test = 1` en zonder automatisering). Daardoor zijn historische klikken uit de bestaande database zichtbaar vanaf 2026-10-14. De bestaande analytics-samenvatting bemonstert de laatste 100.000 events en telde in die recente bemonstering 40 echte affiliateklikken in 7 dagen; de nieuwe dashboardreader telt alle 2.878 echte `affiliate_click`-events sinds 2026-10-14. Dit verschil is een verschil in venster en bronselectie, niet in totaalmeting. Voor de recente 7 dagen blijft de bestaande samenvatting als referentie staan: 40 kliks (26 Amazon, 14 eBay; 11 Amazon.nl, 15 Amazon.de, 13 eBay.nl, 1 eBay.de).

Alle bestaande events zijn genormaliseerd met dezelfde regels als nieuwe events; 2.878 events zijn als legacy afgeleid gemarkeerd. Nieuwe events vanaf de deployment bevatten de acht velden rechtstreeks. De tellers `primary`, `alternative` en `listing` zijn daardoor nu nog `2.878 / 0 / 0`; nieuwe kliks worden direct per plaatsing uitgesplitst.

## 5. Commercieel overzicht in het beveiligde dashboard

De route `/intern/kwaliteit` (beveiligd met `x-admin-key`) bevat de compacte sectie `data-affiliate-overview="phase119"`. De productiecontrole bevestigde de volgende waarden op 2026-12-16 rond 20:24 UTC:

| Onderdeel | Live waarde |
|---|---:|
| Affiliateklikken vandaag | 2 |
| Affiliateklikken laatste 7 dagen | 40 |
| Affiliateklikken laatste 30 dagen | 90 |
| Totaal echte kliks (historie) | 2.878 |
| Amazon vs eBay | 2.852 vs 26 |
| Amazon.nl vs Amazon.de | 2.820 vs 32 |
| eBay (nl + de) | 26 |
| Primair / alternatief / listing | 2.878 / 0 / 0 |
| Productclassificatie | OEM 0 · aftermarket 3 · kit 0 · onbekend 2.875 |
| Paginatype | part_detail 35 · repair 0 · search 2.843 |
| Top onderdeel | `00004007000` (9 kliks) |
| Top model | `br_500` (146 kliks) |
| GSC-kansen zonder kooplink | 500 prioriteitsonderdelen, top 5 zichtbaar in dashboard (o.a. `11251224200` Kogel) |
| Organische bezoeken | **Onbekend** (`NOT_MEASURED_NO_GA4_GSC_SESSIONS`) |
| Kliks per 100 organische bezoeken | **Niet berekenbaar** (`NOT_MEASURABLE_NO_COMPARABLE_ORGANIC_VISITS`) |
| Verkopen | **Onbekend** — geen officiële verkooprapportage geïmporteerd |
| Commissie | **Onbekend** — geen officiële commissierapportage geïmporteerd |

De sectie vermeldt expliciet **“Een klik is geen verkoop.”** De ratio wordt alleen berekend wanneer een expliciete vergelijkbare organische bezoekbron (`comparable: true`) beschikbaar is; eigen paginaweergaven worden daarvoor niet gebruikt. Dezelfde samenvatting is machineleesbaar beschikbaar als `affiliate_overview` in `GET /intern/amazon-continuous` (beveiligd).

## 6. Tests en CI

Nieuwe test: `tests/phase119_amazon_gsc_conversion.test.js` (8 tests) controleert:

- pure GSC-scorer gebruikt alleen gemeten rijen en verzint niets bij ontbrekende data;
- familiekoppeling via fitments, eerste-kooplinkbonus, limiet 500 en vastgelegde lijst;
- exact acht affiliate_click-velden, canonieke normalisatie, geen PII;
- vensters, provider/marketplace/placement, uitsluiting van test- en automatiseringsverkeer, scheiding van kliks/bezoeken/verkopen, ratio alleen bij vergelijkbare data;
- dashboardweergave met caveats en zonder verboden claimtaal;
- acquisitie-audit met 0 nieuwe ASIN's, 4 archiefrijen (3 `NEEDS_EVIDENCE`, 1 `REJECTED`), 0 READY;
- behoud van bestaande templates, releasegrens 15 en Route B-contract;
- bestaande contracten.

Lokale gerichte controles die groen waren: `npm run test:gate`, `tests/phase119_amazon_gsc_conversion.test.js`, `tests/phase68_affiliate_conversion.test.js`, `tests/phase105_affiliate_revenue.test.js`, `tests/phase683_tracking_integrity.test.js`, `tests/phase54a_parts_amazon_affiliate.test.js` (met ongezette Amazon-tag-env), `tests/de18_german_conversion.test.js`, `tests/phase6_catalog_coverage_quality.test.js`, `tests/phase113a_amazon_continuous_admin.test.js` en `tests/phase56b_amazon_exact_match_pilot.test.js`.

CI-controle: de eerste CI-run legde twee echte fouten bloot: een inline script in `PartsDiscoveryPageTemplate.js` bevatte een regex-backslash die in de templatestring een commentaarregel werd (`Unexpected token 'if'`), en de nieuwe test bevatte een letterlijke `/dp/`-fixture die de bestaande uncontrolled-link-scan terecht afkeurde. Beide zijn hersteld in commit `f175765`; daarna waren alle CI-checks groen. De browser-E2E-suite (bestaande Playwright-journeys, inclusief mobiele viewports) is in CI groen. Lokale browseruitvoering in deze container was niet mogelijk door ontbrekende systeembibliotheken; de productie-HTML is via gerichte HTTP-controles gevalideerd en de browser-E2E is door CI bevestigd.

## 7. Productievalidatie na deployment

Bevestigd via `/api/version`:

- commit `967652392c4451461a41943fee523a62077746f7`, branch `main`, environment `production`;
- database verbonden, persistent, analytics-schema gereed, schema-versie 4;
- gedeployed op 2026-12-16T20:22:56.471Z.

Publieke dekking en pagina's:

- `/api/database-monitor/coverage.json` en `/api/database-monitor/buyable-parts.json`: 18.480 onderdelen, 181.394 fitments, Amazon 3.596 aanbiedingen / 2.180 unieke onderdelen, gecombineerd 7.546 unieke onderdelen, overlay afgekeurd 0;
- `/onderdeelnummer/00000071900/`: HTTP 200, directe aanbieding met `data-offer-id="B01BBV75KE"`, `data-placement="primary"`, `data-product-class="kit"`, `data-page-type="part_detail"` en de bijbehorende `offer_id`/`placement`/`product_class`/`page_type` in de clickhandler;
- `/onderdeelnummer/11251224200/`: HTTP 200, geprioriteerd onderdeel zonder directe kooplink, met nieuwe clickvelden en zonder kooplinklek;
- `/kettingzagen/ms-250/onderdelen/`: HTTP 200, 572 koopknoppen met nieuwe attributen (362 listing, 210 alternative), `trackModelAffiliateClick` en de gedeelde GA4-helper;
- `/onderdelen/?q=1125+122+4200`: HTTP 200, 6 zoekresultaatlinks met `listing`/`alternative` en `page_type="search"`;
- `/intern/kwaliteit`: HTTP 200 met `x-admin-key`, sectie `phase119` aanwezig met de hierboven genoemde waarden, disclaimer, GSC-kansen, “Niet berekenbaar” voor de ratio en “Onbekend” voor verkopen/commissie;
- `/intern/amazon-continuous`: HTTP 200 met `x-admin-key`, `affiliate_overview` aanwezig, queue `READY 0`, scheduler actief, bronstatussen zoals vastgelegd;
- homepage: HTTP 200, inline module-script parseert schoon.

## 8. Resterende externe blokkades

1. **Live GSC-toegang** ontbreekt (`GSC_ACCESS_TOKEN`/service-account/OAuth-refresh-token). Daardoor alleen 28-daagse export beschikbaar, geen 90-dagenvergelijking en geen landingspagina-sessies.
2. **Amazon Creators API**: geen credentials (`AMAZON_CREATORS_CLIENT_ID`, `AMAZON_CREATORS_CLIENT_SECRET`); daarnaast moet het Associates-account zijn geaccepteerd, 10 qualifying sales in 30 dagen hebben en per marketplace voor de API zijn geregistreerd.
3. **SiteStripe-batch** niet geconfigureerd (`AMAZON_SITESTRIPE_BATCH_FILE`).
4. **Leveranciersfeed** niet geconfigureerd (`AMAZON_SUPPLIER_FEED_FILE` met `usage_rights`).
5. **Bestaande productlinks** niet geconfigureerd (`AMAZON_EXISTING_LINKS_FILE`).
6. **Verkoop- en commissierapportage** niet geïmporteerd; verkopen en commissie blijven daarom `Onbekend`.

Zodra een geautoriseerde bron beschikbaar komt, kan de bestaande queue/worker nieuwe kandidaten verwerken via Route A/B en Two-Gate en kunnen alleen volledig toegelaten kandidaten via `activate-released` (maximaal 15 per release, approval-id, dry-run + apply) worden geactiveerd. De GSC-top 500 staat klaar om die acquisitie op kooplinkloze onderdelen met bewezen vraag te richten.

## 9. Machineleesbare resultatenlijst

De volledige machineleesbare resultaten staan in `output/phase119/phase119_results.json` (inclusief alle 63 modellen en de top 20 prioriteiten). Samenvatting:

```json
{
  "schema_version": "phase119-results-v1",
  "production_commit": "967652392c4451461a41943fee523a62077746f7",
  "production_deployed_at": "2026-12-16T20:22:56.471Z",
  "pr_number": 418,
  "ci_status": "success",
  "gsc": {
    "data_available": true,
    "period": {"start": "2026-11-02", "end": "2026-11-29", "days": 28},
    "priority_parts": 500,
    "uncovered_parts_with_demand": 1689,
    "measured_model_families": 63,
    "model_families_with_fitments": 58,
    "comparison_status": "NOT_MEASURED_ONLY_ONE_28_DAY_EXPORT_AVAILABLE",
    "landing_pages_status": "NOT_MEASURED_EXPORT_HAS_QUERY_DIMENSION_ONLY"
  },
  "acquisition": {
    "authorized_product_sources": 1,
    "authorized_source_ids": ["EVIDENCE_ARCHIVE"],
    "acquisition_batch_executed": false,
    "new_unique_asins": 0,
    "new_part_asin_links": 0,
    "new_technical_matches": 0,
    "new_active_amazon_nl": 0,
    "new_active_amazon_de": 0,
    "new_unique_amazon_parts": 0,
    "new_first_buy_options": 0,
    "activate_released_attempted": false,
    "archive_priority_intersection": {"rows": 4, "NEEDS_EVIDENCE": 3, "REJECTED": 1, "release_eligible": 0}
  },
  "affiliate_clicks": {
    "measurement_operational": true,
    "production_validation_test_clicks": 1,
    "excluded_test_or_automated": 2,
    "today": 2,
    "last_7d": 40,
    "last_30d": 90,
    "all_time_real": 2878,
    "amazon": 2852,
    "ebay": 26,
    "amazon_nl": 2820,
    "amazon_de": 32,
    "primary": 2878,
    "alternative": 0,
    "listing": 0
  },
  "conversion": {
    "organic_visits": null,
    "organic_visits_status": "NOT_MEASURED_NO_GA4_GSC_SESSIONS",
    "click_rate_per_100_organic_visits": null,
    "click_rate_status": "NOT_MEASURABLE_NO_COMPARABLE_ORGANIC_VISITS",
    "confirmed_sales": null,
    "confirmed_commission_eur": null,
    "sales_commission_status": "NOT_AVAILABLE_NO_COMMISSION_REPORT_IMPORTED",
    "click_is_not_a_sale": true
  },
  "active_preserved": {
    "amazon_active_offers": 3596,
    "amazon_unique_parts": 2180,
    "combined_unique_parts": 7546,
    "overlay_rejected": 0
  },
  "scheduler": {"operational": true, "paused": false, "killed": false, "queue_total": 9023, "ready_for_activation": 0}
}
```

Bijbehorende bestanden:

- `output/phase119/gsc_priority.json` — volledige top 500 en modeldekking;
- `output/phase119/acquisition_status.json` — bronstatus, Creators API-voorwaarden en archiefintersectie;
- `output/phase119/production_validation.json` — productiecontrole en pagina-/dashboardcontroles;
- `output/phase119/phase119_results.json` — machineleesbare eindresultaten inclusief alle 63 modellen.
