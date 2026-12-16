# Wave 10G — Autonome commerciële groei en optimale quotumbenutting

**Datum:** 2026-12-16
**Agent:** Agent 2 (Wave 10G)
**Branch:** `freebuff/3bf727302c64121fb383f69f`
**Productie:** <https://www.stihldecoder.nl>

---

## 1. Samenvatting

1. **De dagrun-ledger is hersteld en faalt dicht.** De oorzaak van `live_api_calls: 0` bij 200 calls was `Number(null) === 0` in zowel `record_ebay_daily_run_outcome.mjs` als `DailyRunLedger.js`. Onbekende waarden blijven nu `null`. De recorder accepteert alleen het rapport van de betreffende run (tenzij expliciet herstel), koppelt `execution.api_calls` aan `api_telemetry` en legt ontdekking en publicatie apart vast. De drie historische records (runs `49471812522`, `49531941434`, `49762441046`) zijn uit hun eigen runrapporten hersteld.
2. **De daadwerkelijke trigger van run `49762441046` is vastgesteld.** Niet Render, maar de GitHub-watchdog startte de run: watchdog-run `49762369209` (`event: schedule`, 09:18:30Z) logde `NO_RUN_IN_WINDOW` met `dispatched: true`; de dagrun startte 09:18:54Z met `triggering_actor: github-actions[bot]`. De Render-dispatcher stond uit (`DISPATCHER_DISABLED`). `workflow_dispatch` is daarom niet als bewijs van een Render-dispatch gebruikt.
3. **Watchdog en dispatcher zijn aangescherpt.** De watchdog leest nu het dagrun-ledger, een mislukte GitHub-query is `RUN_LIST_QUERY_FAILED` (nooit een lege lijst), herstelbeslissingen gebruiken de recovery-inputs, een niet-schrijfbare state blokkeert commerciële dispatch (`STATE_PERSIST_FAILED`), een timeout/onzekere POST wordt vóór een nieuwe poging gereconcilieerd en mislukte/onzekere pogingen zijn begrensd. Een voltooide commerciële batch in het venster blokkeert elke nieuwe commerciële batch.
4. **De structurele oorzaak van de lege eerste-koopwachtrij is hersteld.** De expansiescript las `fitments` uit een verouderd inline-array terwijl de fitments in acht `.jsonl.gz`-shards staan, en Phase 2D bouwde alleen gaten uit bestaande NL-koopbare/Amazon-onderdelen met een permanente dekkingfilter. Nu worden de shards geladen en bouwt de dagrun vijf dynamische wachtrijen (zonder kooplink, zonder NL, zonder DE, kandidaat zonder bewijs, extra aanbieding) met GSC-prioriteit, onderhoud en reparatie bovenaan. De dagrun zoekt daadwerkelijk in `NO_BUY_LINK` en `NO_NL_LINK`/`NO_DE_LINK`, niet alleen in bestaande gaten.
5. **Het quotum wordt automatisch herverdeeld.** Het budget blijft ongewijzigd (commercieel 1.400 calls, daglimiet 5.000, reserve 400). Ongebruikt budget draagt over naar de volgende fase (`nextPhaseAllowance`/`settlePhaseBudget`), de hoogst bewezen opbrengstroutes gaan eerst en een top-up verdeelt het restant. De laatste run gebruikte 200 van 1.400 calls (1.200 ongebruikt); de nieuwe fasering kan bij gevulde wachtrijen het hele budget van 1.400 calls toewijzen.
6. **Amazon blijft onafhankelijk van de Creators API.** De 267 bestaande bewijsrijen zijn opnieuw geleverd aan Agent 1 (`output/wave10g/wave10g_candidate_delivery.json`), nu met Wave 10G-wachtrijjoin. Alternatieve ASIN's blijven behouden, een ontbrekende ASIN in onafhankelijk bewijs is geen afkeuringsreden en `AmazonMatchingPolicy`, `TwoGateVerifier`, Route A/B/C en de overlay zijn niet gewijzigd.
7. **Er is in deze wave geen nieuwe live commerciële batch gestart.** Het venster van 2026-12-16 is al verwerkt en de Render-dispatcher is nog uitgeschakeld. Daarom is de bewezen live groei door Agent 2 in deze wave **0**; de winst zit in de gerepareerde ledger, de werkende wachtrijen, de volledige budgettoewijzing en de aangescherpte dispatchketen voor de volgende run. De productie-activering wacht nog op twee Render-instellingen van de eigenaar.

---

## 2. Analyse van de uitgevoerde dagruns

| Run | Venster (UTC) | Trigger | API-calls (rapport) | ACTIVE vóór → na | Nieuw ACTIVE | Eerste NL / DE | Verzendbewijs | Publicatie |
|---|---|---|---:|---:|---:|---:|---:|---|
| `49471812522` | 2026-12-14 08:00 | geplande run | 206 | 11.066 → 11.070 | 4 | 6 / 0 | 11 (5 NL→DE, 6 DE→NL) | PR #415, gemerged vóór `0717d74` |
| `49531941434` | 2026-12-15 08:00 | dagrun | 200 | 11.070 → 11.070 | 0 | 0 / 0 | 0 | PR #416, gemerged vóór `0717d74` |
| `49762441046` | 2026-12-16 08:00 | **GitHub-watchdog** (`49762369209`) | 200 | 11.070 → 11.070 | 0 | 0 / 0 | 0 | PR #417, squash `0717d74` |

### 2.1 Bewijs van de trigger van `49762441046`

- Watchdog-run `49762369209` had `event: schedule`, startte om 09:18:30Z en logde `NO_RUN_IN_WINDOW` met `dispatched: true`.
- De dagrun `49762441046` startte om 09:18:54Z met `triggering_actor: github-actions[bot]`.
- De Render-dispatcher stond op dat moment uit: `enabled: false`, `disabled_reason: DISPATCHER_DISABLED`.
- PR #417 is squash-gemerged als productiecommit `0717d74cfd382f5e4b8be063a6b2993b7b8c1f5f`; Render deployde die commit. De automatische CI, squash-merge en Render-deployment werkten dus, maar de trigger was de GitHub-watchdog, niet Render.

### 2.2 Waarom de laatste run geen groei opleverde

Het rapport van `49762441046` meldt `first_buy_queue_ranked_parts: 1500` en `first_buy_queue_parts_matched: 0`. De oorzaak was structureel: de expansiescript las fitments uit het verouderde inline-`fitments`-array in plaats van de acht `.jsonl.gz`-shards, en Phase 2D hersorteerde alleen bestaande NL-naar-DE-gaten met een dekkingfilter dat recente onderdelen permanent oversloeg. Daardoor werden de 10.934 onderdelen zonder enige kooplink nooit doorzocht en bleef `matched` op 0. De run gebruikte bovendien maar 200 van de 1.400 toegewezen calls.

---

## 3. Herstel van het dagrun-ledger

### 3.1 Root cause en correctie

| Fout | Bewijs | Correctie |
|---|---|---|
| Onbekend werd 0 | `numeric()` en `DailyRunLedger` gebruikten `Number(null) === 0`; run `49762441046` kreeg `live_api_calls: 0` terwijl het rapport 200 calls had | `toNullableNumber()`; ontbrekende of ongeldige waarden blijven `null` |
| Verkeerd rapport toegerekend | De recorder keek naar een bestaand rapportbestand zonder `run_id` te controleren | Alleen rapporten met het juiste `run_id` worden geaccepteerd; bij herstel alleen expliciet toegestane bronnen |
| API-verbruik niet gekoppeld | `execution.api_calls` en `api_telemetry` liepen uiteen | `browse_quota_calls` uit de telemetrie is leidend voor `live_api_calls`; rapporten bevatten `api_calls_source` |
| Ontdekking en publicatie vermengd | Status `RELEASE_PENDING`/`COMMERCIAL_RUN_COMPLETED` verdoezelde of de PR al gemerged was | Aparte `discovery_status` en `publication_status`; publicatie-update na merge werkt het oorspronkelijke runrecord bij |
| Foute nul kon extra batch toestaan | Een `live_api_calls: 0` bij een mislukte run leek een herkansing zonder verbruik | Een voltooide batch blokkeert altijd; een mislukte run met `live_api_calls: null` geeft `FAILED_WITHOUT_API_EVIDENCE` en geen dispatch; alleen `FAILED` met `0` na aantoonbaar geen API-verbruik komt in aanmerking voor een begrensde herkansing |
| Per-run updates overschreven eerdere velden | Een latere update van dezelfde run wiste metrieken | `recordDailyRunOutcomeForWindow()` voegt per `run_id` samen en behoudt bestaande metrieken |

### 3.2 Herstelde historische records

Bron: `output/wave10g/wave10g_ledger_repair.json` en `data/affiliate/ebay_daily_run_ledger.json`.

| Run | Oud ledger | Nieuw ledger | Bewijs |
|---|---|---|---|
| `49471812522` | `RELEASE_PENDING`, 0 calls, 0 aanbiedingen | `COMMERCIAL_RUN_COMPLETED`, 206 calls, 11.066 → 11.070, +4 ACTIVE, 6 eerste NL, 0 DE, 11 verzendbewijsverbeteringen, PR #415, `PUBLISHED` | Eigen runrapport: `api_calls=206`, `ebay_before.total=11066`, `ebay_after.total=11070`, `first_nl=6`, scheepvaart 5+6; `first_any_buyable_parts_added` blijft `null` omdat het rapport dit niet noemt |
| `49531941434` | `COMMERCIAL_RUN_COMPLETED_NO_NEW_OFFERS`, 0 calls, 0 aanbiedingen | `COMMERCIAL_RUN_COMPLETED_NO_NEW_OFFERS`, 200 calls, 11.070 → 11.070, 0 / 0 / 0, PR #416, `PUBLISHED` | Eigen runrapport |
| `49762441046` | `COMMERCIAL_RUN_COMPLETED_NO_NEW_OFFERS`, 0 calls, 0 aanbiedingen | `COMMERCIAL_RUN_COMPLETED_NO_NEW_OFFERS`, 200 calls, 11.070 → 11.070, 0 / 0 / 0, PR #417, `PUBLISHED`, trigger GitHub-watchdog | Eigen runrapport + watchdogrun `49762369209` |

`output/dual-market/EBAY_DAILY_RUN_OUTCOME.json` is bijgewerkt met dezelfde gecorrigeerde uitkomst voor `49762441046`.

### 3.3 Scheiding van verbruik, ontdekking en publicatie

De workflow `.github/workflows/dual-market-expansion.yml` reset het rapport vóór de run, legt `discovery_status` en `publication_status` apart vast, houdt een openstaande publicatie als `RELEASE_PENDING`/`PUBLICATION_FAILED` en werkt in de workflowuitvoer na merge het record van de oorspronkelijke run en het geüploade uitkomstbestand bij (onbekende nieuwe-aanbiedingstellingen blijven daar `UNKNOWN` en worden niet 0). Een herstelrun (`skip_live_api`, `budget=0`) blijft als `RECOVERY_ONLY` geregistreerd en overschrijft de commerciële uitkomst niet.

---

## 4. Watchdog, dispatcher en overlap

| Onderdeel | Vóór | Na |
|---|---|---|
| Watchdog leest ledger | Nee, alleen GitHub-runs | Ja, `DailyRunLedger` is leidend naast de runlijst |
| Mislukte GitHub CLI-query | Kon als lege runlijst gelden | `RUN_LIST_QUERY_FAILED`, exit 1, nooit `NO_RUN_IN_WINDOW` |
| Herstelbeslissing | Gebruikte recovery-inputs niet | Gebruikt `budget=0`, `skip_live_api=true`, `recover_run_ids` en `force_run=false` |
| Niet-schrijfbare state | Dispatch kon toch doorgaan | `STATE_PERSIST_FAILED`, 0 POST's, geen commerciële dispatch |
| Timeout/onzekere POST | Kon direct opnieuw dispatchen | Poging vóór POST gepersisteerd; timeout/onzekere status wordt eerst gereconcilieerd tegen de runlijst/ledger; daarna pas een nieuwe poging binnen de limiet |
| Mislukte/onzekere pogingen | Onbegrensd | Begrensde tellers per venster (`commercial_dispatches_this_window`, herstelteller, cooldown 15 min) |
| `workflow_dispatch` | Kon als niet-commercieel gelden | Altijd commercieel geclassificeerd |
| Overlap GitHub-watchdog / Render-dispatcher / cron | Losse checks | Zelfde ledger, zelfde persistent state, gedeelde concurrency-groep `affiliate-ebay-quota-shared`; een voltooide commerciële batch blokkeert elke volgende |

**Maximaal één commerciële batch per quotumvenster.** Een `COMMERCIAL_RUN_COMPLETED` of `COMMERCIAL_RUN_COMPLETED_NO_NEW_OFFERS` in het venster geeft `WINDOW_COMMERCIAL_COMPLETED` en geen dispatch. Herstel van een openstaande publicatie gebruikt 0 API-calls en is een aparte, begrensde route; een veilige herkansing na een mislukking vóór API-verbruik blijft begrensd en door de cooldown gescheiden. De bestaande dagrun-guard en concurrency-groep blijven actief.

**Render-dispatcher veilig inschakelen.** De dispatcher faalt na deze fix dicht bij een onleesbare/niet-schrijfbare state, een mislukte runlijst-query en een onzekere POST. Productie meldt nog steeds `enabled: false`, `disabled_reason: DISPATCHER_DISABLED`, `token_status: null`. De eigenaar moet op Render exact deze twee variabelen zetten:

| Variabele | Vereiste waarde | Stand productie |
|---|---|---|
| `EBAY_DAILY_DISPATCH_ENABLED` | `true` | ontbreekt / niet `true` |
| `EBAY_DAILY_DISPATCH_TOKEN` | GitHub-token met `actions: write` op `gel2701/stihl-decoder` | niet zichtbaar zolang de vlag uit staat |

Optioneel: `EBAY_DAILY_DISPATCH_INTERVAL_MINUTES` (standaard 30), `EBAY_DAILY_DISPATCH_TIMEOUT_MS` (standaard 15000), `EBAY_DAILY_DISPATCH_STATE_PATH` (standaard persistente schijf) en `EBAY_DAILY_RUN_LEDGER_PATH`. De workflow `.github/workflows/ebay-daily-dispatch.yml` bewaart de dispatch-state nu via Actions-cache. Zonder de twee verplichte variabelen blijft er geen autonome Render-dispatch.

---

## 5. Vijf dynamische zoekwachtrijen

Bron: `output/wave10g/wave10g_growth_priorities.json` en `output/dual-market/COMMERCIAL_SEARCH_QUEUES.json`, gemeten tegen de huidige repository (18.480 catalogusonderdelen, 181.394 fitmentrijen uit 8 shards, 17.737 fitmentonderdelen, 3.096 GSC-prioriteitsonderdelen, 11.070 ACTIVE eBay-aanbiedingen, 3.446 ACTIVE Amazon-aanbiedingen, 0 calls).

| Wachtrij | Wachtrijgrootte | Opgenomen in queuebestand | Recent overgeslagen (3 dagen) | GSC | Onderhoud | Reparatie |
|---|---:|---:|---:|---:|---:|---:|
| `NO_BUY_LINK` — geen enkele kooplink | 12.970 | 5.000 (veiligheidskap) | 0 | 808 | 37 | 281 |
| `NO_NL_LINK` — wel DE, geen NL | 0 | 0 | 0 | 0 | 0 | 0 |
| `NO_DE_LINK` — wel NL, geen DE | 1.498 | 1.498 | 257 | 423 | 31 | 116 |
| `CANDIDATE_MISSING_EVIDENCE` — open bewijsrij | 1.132 | 1.132 | 0 | 211 | 24 | 61 |
| `EXTRA_OFFER` — al koopbaar, extra aanbieding | 3.755 | 3.755 | 0 | 1.565 | 108 | 291 |

- **Prioriteit:** GSC-modellen eerst (P1 vóór P2/P3), daarna onderhoudsonderdelen, daarna reparatieonderdelen, daarna onderdelen met de meeste modelkoppelingen en minder bestaande aanbiedingen. De volledige wachtrij wordt eerst gesorteerd en pas daarna op 5.000 ingekort, zodat een prioriteitsonderdeel achteraan de catalogus niet verdwijnt.
- **Cooldown:** standaard 3 dagen in plaats van 14, zodat recente NL/DE-dekking de DE-wachtrij niet wekenlang leegmaakt. De 257 recent overgeslagen DE-onderdelen zijn de enige uitzondering; de rest staat klaar.
- **Daadwerkelijk zoeken in beide markten:** `NO_BUY_LINK` doorzoekt per onderdeel zowel `EBAY_NL` als `EBAY_DE` (onafhankelijk, ook als NL geen treffer geeft), `NO_DE_LINK` doorzoekt `EBAY_DE` en `NO_NL_LINK` doorzoekt `EBAY_NL`. `parts_attempted` telt een echte zoekpoging per onderdeel; `first_buy_queue_parts_matched` telt die pogingen (niet alleen hersorteren). `CANDIDATE_MISSING_EVIDENCE` controleert bestaande kandidaten via de bestaande poorten zonder ze te activeren; `EXTRA_OFFER` zoekt extra aanbiedingen voor al koopbare onderdelen.
- **Productie-first admission:** vóór de live run wordt `/api/database-monitor/buyable-parts.json` geladen en gebruikt via `ProductionAdmission.js`. Alleen onderdelen die in de live productiesnapshot nog geen kooplink in die markt hebben, kunnen als eerste NL/DE-kooplink of eerste unieke koopmogelijkheid tellen; zonder beschikbare snapshot blijven die tellers `null` en wordt geen eerste-koopclaim vastgelegd.
- **Bewijslevering Amazon:** `output/wave10g/wave10g_candidate_delivery.json` bevat 267 rijen (205 `EXTRA_OFFER`, 28 `NO_DE_LINK`, 34 `CANDIDATE_MISSING_EVIDENCE`), met behoud van alternatieve ASIN's. Er is niets opnieuw geëxtraheerd en er zijn geen Amazon-regels gewijzigd.

### 5.1 Productie versus repository

De productiecoverage (20:02Z) noemt 7.546 unieke koopbare onderdelen NL en 3.755 DE (NL-only 3.791, DE-only 0), 10.934 catalogusonderdelen zonder enige kooplink en 765 unieke GSC-prioriteitsonderdelen zonder kooplink (364 P1; 79 onderhoud/reparatie). De repositorywachtrij telt 12.970 onderdelen zonder kooplink en 1.498 NL-zonder-DE omdat de repository-offerstelling (11.070 ACTIVE) kleiner is dan de productiestore (13.654 ACTIVE); de productiewaarden zijn de live meetlat.

---

## 6. Quotumbenutting

- **Bestaand budget niet verhoogd:** commercieel 1.400 calls per dagrun, gezamenlijke limiet 5.000 calls, veiligheidsreserve 400. Het effectieve budget is `min(1400, resterend quotum − 400)`.
- **Ongebruikt budget wordt automatisch overgedragen:** elke fase krijgt `min(rest, planned + carry)` en `settlePhaseBudget()` neemt het niet-gebruikte deel mee naar de volgende fase. Een top-up verdeelt het restant in volgorde `NO_DE_LINK`, `NO_BUY_LINK`, `CANDIDATE_MISSING_EVIDENCE`, `NO_NL_LINK`, `EXTRA_OFFER`.
- **Fasegewichten:** seller sweeps 10%, directe DE-verificatie 5%, `NO_DE_LINK` 35%, `NO_BUY_LINK` 25%, `CANDIDATE_MISSING_EVIDENCE` 10%, `NO_NL_LINK` 5%, `EXTRA_OFFER` 5%. De som is 95%; de resterende 5% (70 calls) gaat als top-up naar de hoogste wachtrij.
- **Herhaling vermijden:** de dekking-cooldown (3 dagen) slaat recent gecontroleerde onderdelen over; dezelfde fase zoekt niet opnieuw zonder nieuwe informatie.

| Fase | Gepland bij 1.400 | Toelichting |
|---|---:|---|
| Seller sweeps | 140 | bestaande verificatie |
| Directe DE-verificatie | 70 | bestaande verificatie |
| `NO_DE_LINK` | 490 | + top-up 70 en carry uit eerdere fasen |
| `NO_BUY_LINK` | 350 | nieuwe eerste kooplinks |
| `CANDIDATE_MISSING_EVIDENCE` | 140 | bestaande kandidaten |
| `NO_NL_LINK` | 70 | NL-gat |
| `EXTRA_OFFER` | 70 | extra aanbiedingen |
| **Totaal** | **1.400** | **0 ongebruikt wanneer alle wachtrijen gevuld zijn** |

### 6.1 Gemeten vóór en na (quotum)

| Meetpunt | Laatste run `49762441046` | Run `49531941434` | Run `49471812522` |
|---|---:|---:|---:|
| eBay API-calls | 200 | 200 | 206 |
| Toegewezen budget | 1.400 | 1.400 | 1.400 |
| Ongebruikt budget | 1.200 (85,7%) | 1.200 | 1.194 |
| Nieuwe ACTIVE-aanbiedingen | 0 | 0 | 4 |
| Eerste NL / DE kooplinks | 0 / 0 | 0 / 0 | 6 / 0 |
| Eerste-koopwachtrij gematcht | 0 van 1.500 | — | — |
| Calls per eerste kooplink | n.v.t. | n.v.t. | 34,33 (206/6) |

De nieuwe toewijzing is een berekend repositoryresultaat; de eerstvolgende echte dagrun moet de daadwerkelijke benutting en calls per nieuwe koopmogelijkheid bevestigen. In deze wave is geen extra batch gestart omdat het huidige venster al verwerkt is.

---

## 7. Amazon en kennisbank

- **Geen Creators API gebruikt of nodig gemaakt.** De groei leunt op bestaande lokale/private bewijsrijen en de eBay-zoekroute.
- **267 kandidaten aan Agent 1 geleverd** in `output/wave10g/wave10g_candidate_delivery.json` (zelfde bewijsformaat als Wave 10D/10F, met `wave10g_queue`-join). Alternatieve ASIN's per onderdeel zijn behouden; `alternative_asins_preserved: true`.
- **Geen afkeuring op ontbrekende ASIN.** `missing_independent_asin_is_not_rejection: true`; de bestaande Route A/B/C- en Two-Gate-regels zijn niet gewijzigd (`matching_policy_changed: false`). `AmazonMatchingPolicy.js`, `TwoGateVerifier.js`, `VerifiedOfferRegistry.js`, de overlay en de eigenaarreleases van Agent 1 zijn niet aangeraakt.

---

## 8. Testen, release en productie

### 8.1 Lokale checks

| Check | Uitkomst |
|---|---|
| `node --check` op alle gewijzigde JS-modules en scripts | groen |
| Gerichte tests: wave10b, wave10e watchdog, wave10e dispatcher, wave10f acceptatie, wave10g groei, dual_market_expansion, de2_de_activation, wave8n | **59/59 geslaagd, 0 mislukt** |
| `npm run test:gate` | **7/7 geslaagd** |
| `git diff --check` | schoon |
| Niet-live uitvoering `node scripts/dual_market_affiliate_expansion.mjs` | exit 0; `PLAN_AND_AUDIT_ONLY`; wachtrijsnapshot geschreven; `DUAL_MARKET_REPORT.json` daarna teruggezet |

### 8.2 Release

| Onderdeel | Waarde |
|---|---|
| Branch | `freebuff/3bf727302c64121fb383f69f` |
| Gewijzigde bestanden | `src/affiliate/CommercialSearchQueues.js` (nieuw), `src/affiliate/DailyRunLedger.js`, `src/affiliate/EbayDispatchWatchdog.js`, `src/affiliate/EbayDailyDispatcher.js`, `src/affiliate/WorkflowCoordinator.js`, `scripts/dual_market_affiliate_expansion.mjs`, `scripts/record_ebay_daily_run_outcome.mjs`, `scripts/ebay_daily_dispatch_watchdog.mjs`, `.github/workflows/dual-market-expansion.yml`, `.github/workflows/ebay-daily-dispatch.yml`, `tests/wave10g_commercial_growth.test.js` (nieuw), `tests/wave10e_ebay_daily_dispatcher.test.js`, `tests/wave10f_dispatcher_acceptance.test.js`, `data/affiliate/ebay_daily_run_ledger.json`, `output/dual-market/EBAY_DAILY_RUN_OUTCOME.json`, `output/dual-market/COMMERCIAL_SEARCH_QUEUES.json` (nieuw), `output/wave10g/*` (nieuw), `docs/AGENT_COORDINATION.md`, dit rapport |
| Release | PR #419, head `170c0faf7147a859e74ca06629ef95de33296aec`; squash-merge `2c51911adc8a8520a6956955abc9ce16d1ea320b`; CI groen (10 checks: `quality-gate`, 6/6 `node-contract-shards`, `node-contract-tests`, `trust-audit`, `browser-e2e`); geen bypass |
| Productie | 2026-12-16 20:51Z: `/api/version` = `2c51911adc8a8520a6956955abc9ce16d1ea320b`; `/database-monitor/` HTTP 200 met dispatcherblok; monitor toont herstelde ledger `live_api_calls: 200` |

### 8.3 Productiestand vóór en na deployment

Baseline vóór deployment: **2026-12-16 20:02Z**, productiecommit `0717d74cfd382f5e4b8be063a6b2993b7b8c1f5f`.

| Meetpunt | Vóór (20:02Z, `0717d74`) | Na deployment (20:51Z, `2c51911`) | Verschil | Toelichting |
|---|---:|---:|---:|---|
| eBay ACTIVE-aanbiedingen (productiestore) | 13.654 | 13.654 | 0 | geen nieuwe dagrun in dit venster |
| eBay ACTIVE-aanbiedingen (repository) | 11.070 | 11.070 | 0 | geen nieuwe dagrun in dit venster |
| Amazon ACTIVE-aanbiedingen | 3.596 (NL 1.638 / DE 1.958) | 3.596 (NL 1.638 / DE 1.958) | 0 | geen Agent 1-activatie in deze periode |
| Unieke koopbare onderdelen NL | 7.546 | 7.546 | 0 | productie |
| Unieke koopbare onderdelen DE | 3.755 | 3.755 | 0 | productie |
| Unieke koopbare onderdelen gecombineerd | 7.546 (NL-only 3.791, DE-only 0) | 7.546 (NL-only 3.791, DE-only 0) | 0 | productie |
| Nieuwe eerste kooplinks NL / DE door Agent 2 | 0 / 0 | 0 / 0 (geen run) | 0 | geen extra batch in verwerkt venster |
| Nieuwe unieke koopbare onderdelen door Agent 2 | 0 | 0 | 0 | niet claimen zonder live run |
| GSC-prioriteitsonderdelen zonder kooplink (productie) | 765 (364 P1; 79 onderhoud/reparatie) | 765 (364 P1; 79 onderhoud/reparatie) | 0 | berekend uit productie-buyable en repository-fitments |
| Activiteit laatste venster in monitor | `COMMERCIAL_RUN_COMPLETED_NO_NEW_OFFERS`, `live_api_calls: 0` | `live_api_calls: 200` | **monitorcorrectie bevestigd** | herstelde ledger zichtbaar in productie |
| Render-dispatcher | `disabled` (`DISPATCHER_DISABLED`) | `disabled` (`DISPATCHER_DISABLED`) | 0 | eigenaarconfiguratie ontbreekt nog |

Na deployment gecontroleerd op 2026-12-16 20:51-20:53Z: `/api/version` = `2c51911adc8a8520a6956955abc9ce16d1ea320b` (deployed_at `2026-12-16T20:51:30.300Z`), `/api/database-monitor/coverage.json` met de gecorrigeerde ledger (`last_successful_commercial_batch.live_api_calls: 200`, `outcome: COMMERCIAL_RUN_COMPLETED_NO_NEW_OFFERS`, ongewijzigde dekking), `/api/database-monitor/buyable-parts.json` (7.546 uniek; 13.654 eBay / 3.596 Amazon ACTIVE), `/database-monitor/` HTTP 200 met `data-ebay-dispatcher`, en de onderdeelpagina's `/onderdeelnummer/00009302247/` en `/de/ersatzteil/00009302247/` beide HTTP 200 met Amazon- en eBay-kooplinks. Tijdens de CI van Wave 10G heeft Agent 1 Fase 119 gemerged (#418 productiecommit `9676523`, #420 rapport); het rapport meldt 0 nieuwe ASIN's, 0 nieuwe ACTIVE-aanbiedingen en 0 nieuwe eerste koopmogelijkheden, dus de commerciële nulmeting blijft gelijk. Wave 10G is op `main` squashed als `2c51911` en gedekt door de groene CI van 10 checks.

---

## 9. Bewezen live groei versus repositoryresultaten

| Categorie | Bewezen in deze wave |
|---|---|
| **Live groei door Agent 2** | **0** nieuwe ACTIVE-aanbiedingen, **0** nieuwe eerste kooplinks, **0** nieuwe unieke koopbare onderdelen: geen commerciële batch uitgevoerd in het verwerkte venster en Render-dispatcher nog uit |
| **Repositoryresultaten** | Ledger gerepareerd (206/200/200 calls i.p.v. 0); 5 dynamische wachtrijen (12.970 / 0 / 1.498 / 1.132 / 3.755); 267 kandidaten aan Agent 1; budgettoewijzing 1.400 calls; 59 gerichte tests + quality gate groen |
| **Verbeterd bewijs** | Historische ledgerrecords `49471812522`, `49531941434`, `49762441046` hersteld uit eigen runrapporten; publicatie/ontdekking gescheiden; watchdogtrigger bewezen; kandidatenpakket met behoud van alternatieve ASIN's |
| **Monitorcorrecties** | Na deploy toont de monitor naar verwachting `live_api_calls: 200` voor run `49762441046` in plaats van de foute 0; Database Monitor blijft dezelfde whitelisted velden tonen |

---

## 10. Resterende blokkades en volgende run

1. **Render-instellingen ontbreken (B10):** `EBAY_DAILY_DISPATCH_ENABLED=true` en `EBAY_DAILY_DISPATCH_TOKEN` (GitHub-token met `actions: write`) moeten door de eigenaar op Render worden gezet. Daarna toont de monitor `ENABLED` en volgt de eerste controle binnen 30 minuten.
2. **Eerste echte run met de nieuwe wachtrijen:** de volgende geplande run (2026-12-17 08:00Z-venster) moet aantonen dat `first_buy_queue_parts_matched > 0`, dat het budget richting 1.400 calls wordt benut en dat nieuwe eerste kooplinks in productie verschijnen. Geen handmatige extra batch in het huidige venster.
3. **Geen beheerstoegang tot Render (B4), geen Creators API/SiteStripe/leveranciersfeed (B1-B3):** MPN/GTIN/merkgaten (B5-B7) blijven open; deze wave heeft de afhankelijkheid van de Creators API niet vergroot.
4. **Servicekits:** 0 onderdelen in de catalogus dragen een servicekit-sectie.
