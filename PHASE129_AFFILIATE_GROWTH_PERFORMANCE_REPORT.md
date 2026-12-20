# Fase 129 — Affiliate Growth, Performance & Infrastructuur

**Datum:** 20 december 2026  
**Repository:** `gel2701/stihl-decoder`  
**Productie:** `https://www.stihldecoder.nl`  
**Implementatie-PR:** #459 — head `53ced69b26b246071edf674be036f05fe26388a3`, CI-run `50657121636` (10/10 groen), squash `10b4c6bf9c3f11e0bbcab9c29233649484252a40`  
**Productiecommit:** `10b4c6bf9c3f11e0bbcab9c29233649484252a40` (Render-deploy waargenomen 2026-12-20 17:38:51Z; `/api/version` 200, `environment: production`, database connected/persistent, `analytics_schema_ready: true`, schema 4)  
**Docs-/rapport-PR:** aparte registratie-PR zonder productiecode (deze oplevering).

## Samenvatting

- **10 nieuwe ACTIVE eBay-aanbiedingen** voor **10 nieuwe unieke koopbare onderdelen** toegevoegd: 1× eBay.nl en 9× eBay.de. Productie: **17.539 ACTIVE-aanbiedingen / 7.787 unieke koopbare onderdelen** (was 17.529 / 7.777).
- **GSC-prioriteit 500:** onderdelen zonder kooplink **471 → 461**. Alle 10 nieuwe onderdelen staan in de bestaande GSC-prioriteitslijst (meetperiode 2–29 november 2026).
- **Analytics exact versneld:** `getOutboundTelemetrySummary()` gebruikt nu SQL-aggregatie en een 30s-statecache, met behoud van de volledige keyset-fallback. Productie: **547.943 rijen = `db_row_count`**, **652 modelrijen**, alle kliktotalen exact gelijk aan vóór; **2.887 echte affiliateklikken** (91 direct / 2.796 zoek), 2 testklikken uitgesloten. Productie steady-state **1,71–4,36 s** (mediaan ±2,2 s) en cache-hit **298 ms**, tegen 22,0 s bij de oude nulmeting.
- **Amazon-attributie:** bestaande `tag` en `ascsubtag` zijn niet gewijzigd. Officieel bevestigd zijn alleen de Amazon-tracking-ID en door Amazon toegekende sub-tag Associate-ID's; de letterlijke `ascsubtag`-parameter, lengte/tekens en rapportage zijn op .nl/.de niet officieel gedocumenteerd. Dit blijft **`NEEDS_EVIDENCE`**; er is geen aantoonbare schending gevonden.
- **Redirectketen:** `http://stihldecoder.nl/` → `https://stihldecoder.nl/` → `https://www.stihldecoder.nl/` blijft **2 hops**. De eerste hop is Cloudflare; Cloudflare-config en credentials zijn niet aanwezig en de Render-integratie gaf HTTP 401. Alleen dit onderdeel is **geblokkeerd op edge-toegang**; er is geen onnodige applicatiewijziging gedaan.
- **Conversiemeting:** bestaande CTA-volgorde, CTA-copy, Amazon/eBay-knopvolgorde en ACTIVE-aanbiedingen zijn niet gewijzigd; geen A/B-test. Reproduceerbaar conversieoverzicht toegevoegd met expliciete bronstatus. Geen conclusies over Amazon versus eBay op basis van de kleine officiële aantallen.

## A. Affiliategroei

### A.1 Baseline en productie na deploy

| Onderdeel | Baseline (16:47Z) | Na deploy (17:41Z) | Delta |
|---|---:|---:|---:|
| ACTIVE-aanbiedingen | 17.529 | **17.539** | +10 |
| Unieke koopbare onderdelen | 7.777 | **7.787** | +10 |
| Amazon ACTIVE-aanbiedingen / onderdelen | 3.600 / 2.180 | 3.600 / 2.180 | 0 |
| eBay ACTIVE-aanbiedingen / onderdelen | 13.929 / 6.311 | **13.939 / 6.321** | +10 / +10 |
| NL unieke koopbare onderdelen | 7.631 | **7.632** | +1 |
| DE unieke koopbare onderdelen | 3.918 | **3.927** | +9 |
| Alleen NL | 3.859 | **3.860** | +1 |
| Alleen DE | 146 | **155** | +9 |
| Beide markten | 3.772 | 3.772 | 0 |
| GSC-prioriteit 500 zonder kooplink | 471 | **461** | −10 |

De productiebuyable-snapshot bevat 17.539 ACTIVE / 7.787 unieke onderdelen; alle 10 geïmporteerde onderdelen zijn in `buyable_part_numbers` aanwezig en 10/10 nieuwe onderdeelpagina's gaven HTTP 200.

### A.2 Nieuwe ACTIVE-aanbiedingen (add-only)

| Onderdeel | Marketplace | Item-ID | GSC-positie / impressies / klikken | Prijs (EUR) | Bewijs / levering | Matchtype |
|---|---|---|---|---:|---|---|
| `11297910601` | EBAY_NL | `v1\|388747590226\|0` | 135 / 75 / 1 | 10,94 + 30,29 verzending NL | NL bevestigd | `EXACT_PART_NUMBER_WITH_CORROBORATION` |
| `92910210121` | EBAY_DE | `v1\|297411089246\|0` | 5 / 246 / 3 | 1,62 + 5,90 verzending DE | DE bevestigd | `EXACT_MPN` |
| `11291223001` | EBAY_DE | `v1\|375691769209\|0` | 7 / 244 / 3 | 4,47 + 6,90 verzending DE | DE bevestigd | `EXACT_MPN` |
| `00001227101` | EBAY_DE | `v1\|356117204111\|0` | 10 / 276 / 1 | 5,98 + 6,90 verzending DE | DE bevestigd | `EXACT_MPN` |
| `00009302281` | EBAY_DE | `v1\|353202345389\|0` | 14 / 194 / 2 | 39,20 + 5,90 verzending DE | DE bevestigd | `EXACT_MPN` |
| `11061227400` | EBAY_DE | `v1\|155558240969\|0` | 15 / 147 / 3 | 12,95 + verzending DE | DE bevestigd | `EXACT_MPN` |
| `11237901004` | EBAY_DE | `v1\|375691798843\|0` | 19 / 137 / 2 | 41,66 + 6,90 verzending DE | DE bevestigd | `EXACT_MPN` |
| `11233532700` | EBAY_DE | `v1\|356117105971\|0` | 22 / 137 / 2 | 4,37 + 5,90 verzending DE | DE bevestigd | `EXACT_MPN` |
| `11231212904` | EBAY_DE | `v1\|375806979182\|0` | 23 / 147 / 2 | 5,81 + 6,90 verzending DE | DE bevestigd | `EXACT_MPN` |
| `11231212700` | EBAY_DE | `v1\|155445246277\|0` | 34 / 137 / 2 | 12,95 + verzending DE | DE bevestigd | `EXACT_MPN` |

- **1 aanbieding hersteld uit bestaande `NEEDS_EVIDENCE`-voorraad:** `11297910601` (eBay.nl, `EXACT_PART_NUMBER_WITH_CORROBORATION`, NL-levering bevestigd).
- **9 onderdelen uit live zoekopdrachten:** alle 9 eBay.de/DE-only. Voor `92910210121` leverde de run 2 ACCEPT-aanbiedingen op; add-only import nam 1 eerste kooplink per nieuw onderdeel op (de tweede aanbieding is niet geïmporteerd).
- **Quotum en grenzen:** review recovery 4.300 → 4.230 resterend (113 `getItem`-verzoeken, 61 hergebruikt, 0 fouten/deferred); live acquisitie in 3 batches (15/15/14 onderdelen) met 68 + 67 + 59 = **194 HTTP-calls** (176 search + 18 `getItem`), Browse-restquota **4.220 → 4.030**, limiet 5.000, reserve 120 gerespecteerd, 0× HTTP 429. Geen nieuwe scrapingmethoden en geen testklikken.
- **Import:** 11 gemeten aanbiedingen → 10 geselecteerd → **10 toegevoegd, 0 updates, 0 gate-afwijzingen, 0 conflicten, `verified: true`**. Archief: 11.381 → 11.391 ACTIVE; NL 7.185 → 7.186; DE 4.196 → 4.205; actieve onderdelen in archief 4.338 → 4.348.
- **GSC-dekking:** alle 10 nieuwe onderdelen stonden in de 471 GSC-prioriteitsonderdelen zonder kooplink; dekking gaat naar 461/500 zonder kooplink. De 14 extra GSC-onderdelen voor de gevraagde modellen (MS 210, MS 261, MS 362, MS 880, BG 86, BR 500, BR 600; 2 per model) zijn samen met de top 30 onderzocht. De GSC-export is de opgeslagen periode **2–29 november 2026** (alleen query-dimensie); live GSC-API was niet geautoriseerd.
- **Indexatie:** 2 nieuwe DE-onderdelen (`11291223001`, `00009302281`) zijn direct `index, follow` en verschenen in de DE-sitemap (3.086 → 3.088 URL's). De overige 8 nieuwe pagina's blijven volgens de bestaande publicatiegate `noindex, follow`; er is geen SEO- of publicatietoegang versoepeld.

### A.3 Automatisch aangevuld bewijs en resterende kandidaten

- **Bestaande voorraad:** `data/affiliate/needs_evidence_candidates.json` bevat **1.722 items** (1.600 open, 120 recovered, 2 rejected). De eerdere Fase 128-vermelding van 847 was niet de actuele bestandsstand.
- **Bewijs-audit op 471 ontbrekende GSC-onderdelen:** 2 bestaande Amazon-registertreffers (`42410074100`, `41470074102`) staan `SUSPENDED` wegens eerdere HTTP 404 en zijn **niet heractiveerd**; 0 gearchiveerde ACTIVE eBay-treffers; **53 onderdelen / 93 bestaande NEEDS_EVIDENCE-kandidaten** opnieuw beoordeeld.
- **Review recovery:** 93 kandidaten verwerkt, 113 `getItem`-verzoeken (61 hergebruikt), **1 ACCEPT**, 86 blijven `NEEDS_EVIDENCE`, 6 `REJECTED`; 0 fouten, 0 gedeferd.
- **Live acquisitie:** 44 onderdelen verwerkt: **9 ACCEPT-onderdelen / 10 aanbiedingen**, 13 REVIEW (42 kandidaten), 13 REJECT (312 kandidaten), 9 NO_LISTING_FOUND. Alle 44 checkpoints zijn afgerond.
- **Resterend:** 86 opnieuw gecontroleerde kandidaten blijven `NEEDS_EVIDENCE` (onderdeel van de bestaande 1.600 open ledgeritems); de 13 REVIEW-onderdelen leverden 42 nieuwe bewijskandidaten op die nog niet in de ledger zijn opgenomen. De 2 opgeschorte Amazon-aanbiedingen blijven buiten gebruik.

## B. Analytics

### B.1 Tellingen vóór/na

| Meting | Baseline 16:47Z (oude code) | Pre-deploy 17:31Z (oude code) | Na deploy 17:41Z (nieuwe code) |
|---|---:|---:|---:|
| Totaal telemetrieregels (`rows_read` = `db_row_count`) | 547.394 | 547.654 | **547.943** |
| `telemetry_read.complete` / `row_cap_applied` | true / false | true / false | **true / false** |
| Strategie | volledige keyset-read | volledige keyset-read | **`sql_aggregate`** |
| Detail-clickrijen gelezen | 547.394 | 547.654 | **2.889** |
| Niet-canonieke rijen gelezen | — | — | **0** |
| Echte affiliateklikken | 2.887 | 2.887 | **2.887** |
| Directe productklikken / zoekfallback | 91 / 2.796 | 91 / 2.796 | **91 / 2.796** |
| Testaffiliateklikken (uitgesloten) | 2 | 2 | **2** |
| Test-/botgebeurtenissen | 9 | 9 | **9** |
| Modelrijen (`by_model_ctr`) | 652 | 652 | **652** |

De toename van 549 rijen tussen 16:47Z en 17:41Z zijn nieuwe productie-events (vooral paginaweergaven); alle klik-, decoder-, passport- en testtotalen zijn exact gelijk gebleven. Er zijn geen historische klikken verdwenen en geen dubbele tellingen ontstaan.

### B.2 Optimalisaties

- **SQL-aggregatie:** totalen per `event_type`/`is_test` en per tijdvenster worden in SQLite geaggregeerd; metadata worden gegroepeerd via JSON1. Alleen `affiliate_click`-rijen (2.889 van 547.943, ±0,53%) worden nog volledig voor detailclassificatie gelezen.
- **Geen 100.000-cap:** `complete: true`, `rows_read = db_row_count`, `row_cap_applied: false`, `pagination: sql_aggregate`.
- **Cache:** 30 seconden, state-token `COUNT(*):MAX(id):MAX(created_at)`, met invalidatie in `trackEvent`. Bij nieuwe events is het resultaat direct opnieuw exact; bij ongewijzigde database is de cache-hit 298 ms.
- **Fallback:** de bestaande volledige keyset-leesfunctie en samenvattingslogica blijven aanwezig als veilige terugval; geen schemawijziging en geen versoepeling van test-/botfilters.
- **Pariteit:** gerichte test bevestigt byte-identieke samenvatting tegen de oude volledige telling op >100.000 rijen en bevestigt cachegedrag; de lokale benchmark op 550.000 synthetische rijen gaf byte-identieke output.

### B.3 Responstijden en databasebelasting

| Situatie | Responstijd | Toelichting |
|---|---:|---|
| Baseline oude code (16:47Z, 547.394 rijen) | **22,0 s** | volledige read |
| Oude code vlak vóór deploy (17:31Z, 547.654 rijen) | 3,59 s | opgewarmde productiemeting |
| Eerste call direct na deploy (17:39:04Z, 547.871 rijen) | 8,09 s | koude eerste call na herstart |
| 6 opeenvolgende productie-calls (17:39:33–17:39:56Z, 547.898–547.908 rijen) | **1,93 / 4,36 / 2,51 / 1,84 / 1,77 / 1,71 s** | alle `cache: miss` doordat tussentijds nieuwe events binnenkwamen; mediaan ±2,19 s |
| Eindverificatie koud (17:41:11Z, 547.943 rijen) | **1,72 s** | `sql_aggregate`, `cache: miss` |
| Eindverificatie direct daarna (cache-hit) | **0,30 s** | `cache: hit`, `cache_age_ms: 300`; data identiek op `generatedAt` na |
| Lokale synthetische benchmark (550k rijen) | oud 5,4–7,3 s; nieuw 2,3–2,8 s koud; 45–56 ms cache-hit | byte-identieke output |

Het doel “onder 3 seconden voor het normale monitoroverzicht” wordt in de normale opgewarmde productiepraktijk gehaald (5 van 6 opeenvolgende calls <3 s; eindverificatie 1,72 s; cache-hit 0,30 s). De allereerste koude call na deploy (8,09 s) en één drukke call (4,36 s) bleven hoger; er wordt daarom geen absolute <3 s-garantie voor elke individuele koude of gelijktijdige call geclaimd. De structurele databasebelasting daalt doordat niet langer 547k volledige rijen worden gematerialiseerd, maar 2.889 clickdetailrijen plus SQL-aggregaten.

## C. Amazon-attributie

### C.1 Onderzochte officiële bronnen

- Amazon.nl PartnerNet operating policies (bijgewerkt 14 april 2026): `https://partnernet.amazon.nl/help/operating/policies`
- Amazon.de PartnerNet operating policies (27 november 2025): `https://partnernet.amazon.de/help/operating/policies`
- Amazon.de Linking: `https://partnernet.amazon.de/help/operating/linking`
- Amazon.nl/.de reports: `https://partnernet.amazon.nl/welcome/topic/reports`, `https://partnernet.amazon.de/welcome/topic/reports`
- PartnerNet-help: `GP38PJ6EUR6PFBEC` (.nl), `GJMMT7G4C8K4Y3AY` (.de)
- Amazon Attribution API/overview: `https://advertising.amazon.com/API/docs/en-us/guides/amazon-attribution/overview`

### C.2 Officieel bevestigd, voorwaarden en onzekerheden

- **Bevestigd:** de bestaande tracking-ID (`tag=srihldecoder2-21` voor .nl, `tag=srihldecode00-21` voor .de) blijft de affiliatekoppeling; Amazon beschrijft daarnaast door Amazon toegekende sub-tag Associate-ID's (op aanvraag/goedkeuring) en verbiedt koppeling aan individuele eindgebruikers. SiteStripe en de gerapporteerde Tracking-ID/sub-tag zijn de officiële rapportage-ingangen.
- **Niet officieel bevestigd:** de letterlijke `ascsubtag`-parameter, de toegestane lengte/tekens en of de huidige vrije waarden in de .nl/.de-rapportage zichtbaar zijn. De officiële pagina's noemen `ascsubtag` niet als gedocumenteerde parameter.
- **Beoordeling:** technisch geldige URL's met behoud van `tag`; niet aantoonbaar verboden en geen concreet risico bewezen. De bestaande Amazon-links zijn daarom **niet gewijzigd**. Onzekerheid over officiële ondersteuning, goedkeuring en rapportabiliteit van `ascsubtag` op .nl/.de staat als **`NEEDS_EVIDENCE`**.
- **Huidige productie:** attributie-audit na deploy: 485 Amazon-ankers met 485× geldige tag en 485× geldige `ascsubtag`, 0 ontbrekend/verkeerd/dubbel. Geen officiële PartnerNet-sub-ID-aanvraag of rapportage-export aanwezig.

## D. Infrastructuur

### D.1 Redirects vóór/na

| Ingang | Route | Hops | Status |
|---|---|---:|---|
| `http://stihldecoder.nl/` | 301 → `https://stihldecoder.nl/` (Cloudflare) → 301 → `https://www.stihldecoder.nl/` (200) | **2** | ongewijzigd; eerste hop bij edge |
| `http://stihldecoder.nl/phase129-redirect-check?utm_source=audit&x=1` | pad en query behouden over beide hops; eindigt 404 op www (niet-bestaand pad) | 2 | pad/query behouden, geen loop |
| `http://www.stihldecoder.nl/` | 301 → `https://www.stihldecoder.nl/` (200) | 1 | correct |
| `https://stihldecoder.nl/...` | 301 → `https://www.stihldecoder.nl/...` | 1 | correct |
| `https://www.stihldecoder.nl/` | 200 | 0 | correct |

- **Edge-eigenaar:** beide hops tonen `server: cloudflare` en `cf-ray`; de www-origin toont `x-render-origin-server: Render`. De eerste redirect gebeurt dus bij Cloudflare vóór de Node.js-app.
- **Gewenste route:** `http://stihldecoder.nl/` → `https://www.stihldecoder.nl/` in **1 hop**, met behoud van pad en query. Exacte wijziging: voeg in Cloudflare (zone `stihldecoder.nl`) een Redirect Rule toe voor `http://stihldecoder.nl/*` → `https://www.stihldecoder.nl/$1` (301, query string behouden), of laat de bestaande apex-naar-https-regel direct naar de www-host verwijzen; verwijder daarbij de dubbele tussenstap. Als Render de eerste hop zou beheren, is de equivalent een custom-domain-redirect apex → `https://www.stihldecoder.nl` met behoud van pad/query. Geen van beide configuraties is in de repository aanwezig.
- **Blokkade:** geen Cloudflare-configuratie of credentials in de workspace; Render-integratie gaf `Unauthorized` (HTTP 401). Daarom is uitsluitend dit onderdeel **geblokkeerd** en is geen applicatiewijziging gemaakt. De affiliate-uitbreiding is hierdoor niet geblokkeerd.

### D.2 Canonical, sitemap en interne links

- **Canonicalcontrole:** home, NL-modelonderdelen, DE-modelonderdelen, NL-onderdeelpagina en DE-onderdeelpagina hebben alle de canonieke `https://www.stihldecoder.nl/...`-URL; `canonical_is_primary: true`, geen apex/HTTP-canonical.
- **Interne links:** 0 niet-canonieke absolute ankerlinks op de gecontroleerde pagina's.
- **Sitemap:** index HTTP 200 met 2 children; NL 4.385 URL's en DE 3.088 URL's na deploy (7.473 totaal; vóór deploy 3.086 DE / 7.471 totaal), 0 niet-canonieke URL's; beide child-sitemaps en `robots.txt` HTTP 200. De 2 nieuwe DE-onderdelen die aan de publicatiegate voldoen zijn toegevoegd.

## E. Commerciële meetbaarheid

### E.1 Beschikbare officiële en eigen cijfers

| Bron | Periode | Klikken | Besteld | Verzonden | Commissie | Conversieratio | Opbrengst / 100 klikken |
|---|---|---:|---:|---:|---:|---:|---:|
| Amazon Associates (officiële dashboardexport, `reports/phase106_operational_status.json`) | 2 nov–1 dec 2026 (bekend) | 1.913 | 2 | 2 (niet bevestigd kwalificerend) | € 3,54 | 0,1045% (gerapporteerd 0,1%) | € 0,185 |
| Amazon-overzicht (door gebruiker geleverd, Fase 128 A.1) | **onbekend** | 1.622 (NL-tag 1.599) | 2 indirect, 0 direct | niet geleverd | € 3,54 | 0,1233% (NL-tag 0,1251%) | € 0,2182 |
| eBay EPN | — | **NOT_AVAILABLE** | **NOT_AVAILABLE** | **NOT_AVAILABLE** | **NOT_AVAILABLE** | **NOT_AVAILABLE** | **NOT_AVAILABLE** |

De twee Amazon-rapporten hebben verschillende of onbekende periodes en worden **nooit samengevoegd**. De 17 december-overzicht staat niet vast als alleen 17 december; periode en tijdzone zijn onbekend. Verzonden artikelen zijn geen bevestigde kwalificerende verkopen.

### E.2 First-party diagnostiek (geen officiële klik-, bezoekers- of omzetcijfers)

| Venster | Echte affiliateklikken | Direct | Zoekfallback | Amazon / eBay | Eerste-partij paginaweergaven |
|---|---:|---:|---:|---:|---:|
| 24 uur | 1 | 1 | 0 | 1 / 0 | 34.294 |
| 7 dagen | 35 | 28 | 7 | 21 / 14 | 115.512 |
| 28 dagen | 96 | 82 | 14 | 67 / 29 | 156.144 |
| 30 dagen | 97 | 82 | 15 | 68 / 29 | 160.638 |
| 90 dagen / alle data | 2.887 | 91 | 2.796 | 2.857 / 30 | 219.120 |

- **Verhouding direct versus zoek:** alle data 91 direct (3,15%) tegen 2.796 zoekfallback (96,85%); laatste 28 dagen 82 direct tegen 14 zoekfallback. First-party klikken zijn diagnostisch, geen officiële marketplaceklikken en geen unieke menselijke bezoekers; 2 testklikken zijn uitgesloten.
- **Conversieratio en opbrengst per 100 bezoekers:** alleen berekenbaar voor officiële rapporten met bekende periode; **opbrengst per 100 bezoekers is `NOT_MEASURABLE`** door ontbrekende organische bezoekersnoemer en ontbrekend officieel commissieledger.
- **Per model/onderdeel:** officiële bestellingen en commissies zijn **`NOT_ATTRIBUTABLE`**; het overzicht bevat 652 modelrijen en partiële first-party onderdeelprestaties, uitsluitend diagnostisch.
- **Vergelijking Amazon versus eBay:** **`NOT_COMPARABLE`** (geen officiële eBay-data, niet-uitgelijnde Amazon-periodes, slechts 2 bestelde items per rapport). Er wordt **geen conclusie** over het verschil getrokken.
- **Reproduceerbaar overzicht:** `scripts/phase129_conversion_overview.mjs`; snapshots `output/phase129/conversion_overview_before.json` en `conversion_overview_after.json`; dezelfde snapshot levert byte-identieke output.
- **Nog ontbrekend:** officiële eBay EPN-export, periode/tijdzone van het 17 december-Amazon-overzicht, officiële Amazon-sub-ID-rapportage, organische bezoekersnoemer, officiële order-/commissiegegevens per model en onderdeel, en live GSC-credentials.

## F. Oplevering

### F.1 PR, commits, CI en deployment

- **PR #459:** `Phase 129: fast exact analytics, GSC-driven eBay growth and conversion baseline`; head `53ced69b26b246071edf674be036f05fe26388a3`; CI-run `50657121636`: **10/10 groen** (quality-gate, 6× node-contract-shard, node-contract-tests, trust-audit, browser-e2e); squash-merge `10b4c6bf9c3f11e0bbcab9c29233649484252a40`.
- **Main-CI na merge:** commit `10b4c6bf...`: **10/10 groen**.
- **Lokale controles:** gerichte tests 20/20 (`phase129_analytics_performance` 3/3, `phase128_affiliate_attribution_revenue` 5/5, `wave7_revenue_seo_localization` 5/5, `phase129_conversion_overview` 7/7); `npm run test:gate` 7/7; `node --check` op gewijzigde scripts; `git diff --check` schoon; affiliate-consistentie 0 overtredingen.
- **Deployment:** Render auto-deploy vanaf `main`; eerste volledige 200-respons om 17:38:51Z (kortstondige 502 tijdens herstart om 17:38:11Z); `/api/version` op `10b4c6bf9c3f11e0bbcab9c29233649484252a40`, `environment: production`, database connected/persistent/`analytics_schema_ready: true` schema 4.

### F.2 Productieverificatie na deploy

- **Buyable:** 17.539 ACTIVE / 7.787 unieke koopbare onderdelen; NL 7.632; DE 3.927; beide 3.772; alleen NL 3.860; alleen DE 155; Amazon 3.600 aanbiedingen / 2.180 onderdelen; eBay 13.939 aanbiedingen / 6.321 onderdelen; 10/10 geïmporteerde onderdelen koopbaar.
- **Nieuwe onderdeelpagina's:** **10/10 PASS** — HTTP 200, direct itemlink aanwezig, host `ebay.nl`/`ebay.de`, `campid=5339245312`, juiste `mkrid` (NL `1346-53482-19255-0`, DE `707-53477-19255-0`), `customid=sd_eb_...`, marketplace-markering/badge. Geen affiliatelinks geopend. 2 pagina's `index, follow`; 8 pagina's `noindex, follow` volgens bestaande publicatiegate.
- **Analytics:** `analytics-summary.json` HTTP 200, 547.943 rijen = `db_row_count`, `complete: true`, `row_cap_applied: false`, `strategy: sql_aggregate`, `detail_click_rows_read: 2889`, `noncanonical_rows_read: 0`, 652 modelrijen; koud 1,72 s, cache-hit 0,30 s met identieke data op `generatedAt` na.
- **Attributie-audit na deploy:** 41 pagina's (40× HTTP 200, 1 bekende 404), 1.076 ankers, 803 direct / 273 zoek; Amazon 485× geldige tag en `ascsubtag`; eBay 591× geldige campid, mkrid en `customid`; **1.076/1.076 attributie-gereed**, 0 ontbrekend/verkeerd/dubbel.
- **DE-4 productieverificatie:** **62/62 geslaagd** met `DE_INDEX_APPROVED=true` (147 pilotmodelpagina's, 17.205 bevestigde leveringsregels, 4.529 DE-aanbiedingen op 2.534 onderdelen in repository, NL-rotatie en tags ongewijzigd). Launch-readiness: exit 0 met `DE_INDEX_APPROVED=true`.
- **Bewijsbestanden:** `output/phase129/production_verification.json`, `buyable_after.json`, `coverage_after.json`, `analytics_summary_before.json`, `analytics_summary_pre_deploy.json`, `analytics_summary_after.json`, `conversion_overview_before.json`, `conversion_overview_after.json`, `attribution_audit_after.json`, `redirect_audit.json`, `growth_selection.json`, `review_recovery.json`, `ebay_acquisition.json`, `ebay_import_receipt.json`, batches/checkpoints.

### F.3 Resterende aandachtspunten

1. **Redirect: geblokkeerd op edge.** `http://stihldecoder.nl/` blijft 2 hops tot Cloudflare- of Render-edge-toegang beschikbaar is; exacte wijziging staat in §D.1.
2. **Amazon `ascsubtag`:** officiële ondersteuning/goedkeuring/rapportabiliteit op .nl/.de blijft `NEEDS_EVIDENCE`; bestaande links en `tag` zijn veilig behouden.
3. **Geen officiële eBay EPN-export, live GSC-toegang of periode van 17 december:** commerciële vergelijking en omzet per 100 bezoekers blijven niet meetbaar; geen omzet-, klik- of conversiestijging geclaimd.
4. **Publicatiegate nieuwe pagina's:** 8 van de 10 nieuwe pagina's blijven `noindex, follow` tot bestaande SEO-publicatiegoedkeuring; 2 nieuwe DE-pagina's zijn indexeerbaar en in de sitemap opgenomen.
5. **Analytics-randgevallen:** eerste koude call na deploy was 8,09 s en één drukke meting 4,36 s; normale opgewarmde calls en eindverificatie lagen onder 3 s. Cache-hits treden alleen op als de database tussen twee calls niet wijzigt.
6. **Kandidaten:** 42 nieuwe REVIEW-kandidaten (13 onderdelen) en 2 opgeschorte Amazon-aanbiedingen wachten op aanvullend bewijs; niets is heractiveerd of versoepeld.
7. **Visuele controle:** de nieuwe DE/NL-onderdeelpagina's zijn via HTTP/HTML gecontroleerd, niet visueel in een browser bekeken; de eigenaar wordt geadviseerd de nieuwe badges en knoppen visueel te controleren.
