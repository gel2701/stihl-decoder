# Wave 10J — Lost Offer Recovery & Autonomous Growth

**Datum:** 2026-12-24 — afgerond 2026-12-25 00:10 UTC
**Agent:** Agent 2 (Wave 10J)
**Branch:** `freebuff/wave10j-lost-offer-recovery` vanaf `main` `cd1ac8253c10ca74c68f990e537ad5265d155f26`
**Status:** afgerond en gepubliceerd: alle acht verloren dagrun-artefacten veiliggesteld en geanalyseerd; recency-veilige herstelroute, crashpersistentie, monitorzichtbaarheid, null-veilige telemetrie, vijf-wachtrijen-regressietest en Amazon-bewijsverrijking geïmplementeerd; hersteloffers gepubliceerd via de bestaande recovery-workflow en op productie gevalideerd.
**Release:** code-PR **#502** (head `bddb4b13b74cff86c078544ed4132bfeafb32108`, CI run `51689296795` 10/10 groen, squash `ef37c8bcfc58bfbc55dd4ddbecf67c90c0913914`, productie live 2026-12-24T23:58:16Z); recovery-dispatch run **`51690205322`** (mode `RECOVERY`, 0 live calls, succesvol 00:07:07Z); herstel-PR **#503** (head `043dae6f926e86bce3aae4f0e8fa247a35e00f35`, CI 10/10 groen, squash `7621c2864fb6955b5d7ad76bd18fe11657bd51c9`, productie live 2026-12-25T00:06:34Z). Bewijs: `output/wave10j/wave10j_recovery_publication.json`, `output/wave10j/wave10j_production_snapshot.json`, `docs/AGENT_COORDINATION.md` §7.0j en §12.

## 1. Samenvatting

- **Acht mislukte dagruns (17–24 december 2026)** faalden alle vóór publicatie met `FAILED_BEFORE_PUBLICATION` en `live_api_calls: null`. Hun oorspronkelijke GitHub-artefacten zijn ongewijzigd en met SHA-256 vastgelegd in `output/wave10j/original_artifacts/` en `output/wave10j/original_release_artifacts/`; manifest `output/wave10j/wave10j_original_artifacts_manifest.json`. Het oudste rapport-artefact verloopt 2026-12-31.
- **Herstel uit oude runs:** over de acht runs samen 169 ruwe nieuwe aanbiedingen (met 116 dubbele sleutels tussen artefacten) en 4.871 ruwe wijzigingen. Na deduplicatie op `part_number|item_id|marketplace` en vergelijking met de actuele main-store (12.794 ACTIVE): **27 werkelijk nieuwe ACTIVE `EBAY_DE`-aanbiedingen voor 26 unieke onderdelen** en **717 verbeterde aanbiedingen** (638 nieuwere DE-bewijzen, 79 nieuwe DE-bevestigingen, 81 nieuwe DE-affiliate-URL's, 12 nieuwere NL-bewijzen, 17 nieuwe NL-affiliate-URL's). Verwachte repositorystore na merge: **12.821 ACTIVE** (0 verwijderd), met **11 nieuwe DE-koopbare onderdelen**.
- **24 bekende verloren aanbiedingen** (`output/wave10i/wave10i_lost_offers_preserved.json`): 7 staan inmiddels in main door Agent 1-groei, **17 zijn werkelijk nieuw ten opzichte van main** en zitten in de 27 hersteloffers. Alle 24 zijn na herstel gedekt.
- **636 updates uit run `50082599021`:** 615 NL-aanbiedingen hadden in de uitgangssituatie al DE-bewijs; 593 kregen nieuwer bewijs, 22 een nieuwe bevestiging. Geen nieuwe commerciële batch nodig.
- **Prioriteit-8 (onderdelen zonder DE-koopmogelijkheid):** vier (`00008933706`, `00009975523`, `00007047400`, `11060291210`) zijn in main al DE-koopbaar; de overige vier (`11460302002`, `96400031600`, `11191628915`, `92272160600`) krijgen via herstel een `EBAY_DE`-aanbieding en DE-bewijs. Na herstel zijn alle acht DE-koopbaar.
- **Herstelpublicatie en productie:** herstel-PR #503 voegt 27 ACTIVE `EBAY_DE`-offers toe (12.794→12.821 in de repositorystore, 0 verwijderd, 0 DE/NL-bewijsverlies, 845 gewijzigde records) en is live. Productie 00:06:50Z: **18.904 ACTIVE** (+27 eBay; Amazon 3.600 ongewijzigd), **15.304 eBay**, **EBAY_DE 4.571→4.598 (+27)**, **DE-koopbare onderdelen 4.517→4.541 (+24)**, 8.426 unieke koopbare onderdelen (0 nieuw uniek; alle 24 nieuw DE-koopbare waren al NL-koopbaar), NL 7.731, beide markten 3.846 (+24). Alle 8 prioriteitsonderdelen hebben een DE-productpagina (HTTP 200) met zichtbare `mkrid=707`-kooplink; Database Monitor toont 8 mislukte dagruns, laatste run `51547521458` met API-verbruik `null`, en alert `EBAY_DAILY_RUN_FAILED`.
- **Dagrun 25 december:** op 25-12 rond 00:09 UTC nog niet waarneembaar; geplande cron 25-12 08:30 UTC. Alleen de handmatige recovery-run `51690205322` (0 live calls) is sinds 24-12 uitgevoerd. Geen dubbele of geforceerde commerciële batch gestart; status `PENDING_NOT_YET_OBSERVABLE`.
- **Storing voorkomen:** recency-veilige eBay-merge (nooit downgrade per land), recovery-precedence boven audit/skip, crashcheckpoint met atomaire store/coverage/queues-flush en SIGTERM/SIGINT-handler, onbekend API-verbruik blijft `null`, mislukte dagruns zichtbaar in Database Monitor, en een end-to-end regressietest die alle vijf wachtrijen via gesimuleerde eBay-API-responses doorloopt plus een SIGTERM-crashtest.
- **Amazon-bewijsverrijking:** 147 NEEDS-rijen / 56 onderdelen zonder Amazon-dekking (inclusief de 28 rijen / 14 onderdelen zonder enige koopoptie) verrijkt uit bestaande bronnen: 146/147 rijen inhoudelijk, 147/147 onderdeelidentiteitsbewijs, 93 rijen met gedateerd archiefherstel, 121 rijen met 416 alternatieve ASIN's (37 nieuw toegevoegd), 115 rijen NL-levering, 0 DE-levering, 1 officieel document. Geen Creators API, geen activatie, Agent 1 blijft eigenaar.

## 2. Synchronisatie en afstemming

- Gelezen: `AGENTS.md`, `docs/AGENT_COORDINATION.md`, `docs/RELEASE_MERGE_PROTOCOL.md`, `WAVE10I_COMMERCIAL_PRODUCTION_ACCEPTANCE_REPORT.md`, de relevante engines en de acht run-artefacten.
- Branch gemaakt vanaf `origin/main` `cd1ac8253c10ca74c68f990e537ad5265d155f26` (PR #499); vóór push gecontroleerd dat `origin/main` nog gelijk is.
- **Afstemming Agent 1 over de gedeelde eBay-store:** Wave 10J wijzigt `data/affiliate/ebay_offers.json` niet in de code-PR. Publicatie van hersteloffers gebeurt uitsluitend via de bestaande recovery-workflow met `scripts/merge_ebay_offers_lossless.mjs`, die nu gebruikmaakt van de recency-veilige `mergeEbayOfferRecord` en geen nieuwere resultaten van Agent 1 overschrijft. De `EBAY_DE`-aanbiedingen en NL/DE-bewijzen worden daarna door Agent 1 als eigenaar geaccepteerd op main.
- Geen Codex Review. Geen wijziging aan Amazon-matchingregels, `TwoGateVerifier`, Route A/B/C of Agent 1-eigenaarsbestanden.

## 3. Herstel van alle verloren commerciële resultaten

### 3.1 Veiliggestelde oorspronkelijke artefacten

Alle acht rapport-artefacten (`dual-market-report-<run_id>`) en release-artefacten (`dual-market-release-report-<run_id>`) zijn gedownload, ongewijzigd bewaard en gehasht in `output/wave10j/wave10j_original_artifacts_manifest.json`. Het manifest bevat per run SHA-256, bytegrootte, inhoud en de exacte `EBAY_DAILY_RUN_OUTCOME.json`-uitkomst (`FAILED`, `FAILED_BEFORE_PUBLICATION`, `live_api_calls: null`).

### 3.2 Run-voor-run vergelijking met eigen uitgangssituatie

Baseline per run = `data/affiliate/ebay_offers.json` op de `head_sha` van die run; artefact = `ebay_offers.json` uit het rapport-artefact. Details: `output/wave10j/wave10j_run_recovery_analysis.json`.

| Run-ID | Window start UTC | Baseline | Artefact | Nieuw ACTIVE | Nieuwe onderdelen | Gewijzigd | Nieuw DE bevestigd | Nieuwere DE bewijzen | Verwijderd |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 50082599021 | 2026-12-17T08:00Z | 11.285 | 11.309 | 24 | 23 | 636 | 22 | 593 | 0 |
| 50265779220 | 2026-12-18T08:00Z | 11.309 | 11.331 | 22 | 21 | 651 | 26 | 604 | 0 |
| 50477106541 | 2026-12-19T08:00Z | 11.331 | 11.355 | 24 | 23 | 665 | 41 | 603 | 0 |
| 50636552915 | 2026-12-20T08:00Z | 11.355 | 11.375 | 20 | 19 | 569 | 34 | 453 | 0 |
| 50762641525 | 2026-12-21T08:00Z | 11.375 | 11.394 | 19 | 18 | 585 | 48 | 455 | 0 |
| 51099797347 | 2026-12-22T08:00Z | 11.394 | 11.413 | 19 | 18 | 581 | 46 | 453 | 0 |
| 51288684707 | 2026-12-23T08:00Z | 11.413 | 11.435 | 22 | 21 | 596 | 44 | 472 | 0 |
| 51547521458 | 2026-12-24T08:00Z | 11.435 | 11.454 | 19 | 18 | 588 | 51 | 455 | 0 |

### 3.3 Deduplicatie en nieuwste geldige bewijsvoering

- Dedupe-sleutel: `part_number|item_id|marketplace` (canoniek onderdeelnummer, eBay item-ID, marketplace).
- 116 dubbele toegevoegde sleutels tussen artefacten zijn samengevoegd; per sleutel is de nieuwste geldige bewijsvoering behouden.
- Union ten opzichte van main `cd1ac825` (12.794 ACTIVE): **27 nieuwe ACTIVE `EBAY_DE`-offers voor 26 onderdelen**; **717 verbeterde offers**. Geen nieuwe NL-koopbare onderdelen; **11 nieuwe DE-koopbare onderdelen**: `11061490600`, `11191628915`, `11280343000`, `11381200600`, `11383502704`, `11401200613`, `11460302002`, `11461400600`, `42411201800`, `92272160600`, `96400031600`.
- Recency-veilige merge in `src/affiliate/EbayOfferStore.js`: per land worden nieuwere bevestigde bewijsvoeringen en verificatietijdstempels beschermd; `checked_at` gaat nooit omlaag; verouderde observaties (titel/MPN/merken/prijs) overschrijven geen geldige waarde. Simulatie van de acht artefacten in chronologische volgorde over main: 27 toegevoegd, 12.821 offers, 845 gewijzigde records, **0 downgrades**, 0 verwijderd; prijsverschillen 0.
- Bewijs: `output/wave10j/wave10j_recovery_union.json` (volledige 27 nieuwe records en 717 verbeterde records met voor/na).

### 3.4 24 bekende verloren aanbiedingen en prioriteit-8

`output/wave10j/wave10j_lost_offers_recovery.json`:

- 24 bekende aanbiedingen: 7 al in main, **17 nieuw hersteld**; alle 24 na herstel gedekt.
- Run `50082599021`: 636 gewijzigde aanbiedingen; 615 NL-aanbiedingen met DE-bewijs (593 nieuwer bewijs, 22 nieuwe bevestiging); velden o.a. `shipping_cost_de` 257, `affiliate_url_de` 66, `ships_to_de` 32, `shipping_status_de` 22, `shipping_destinations_de` 32, `de_activation` 21.
- Prioriteit-8:

| Onderdeel | Main vóór herstel | Herstel | Verwachting na herstel |
|---|---|---|---|
| `00008933706` | 1 offer, NL+DE koopbaar | 1 nieuwe offer + 1 verbetering (runs 500, 515) | DE-koopbaar, nieuwer bewijs |
| `11460302002` | 1 offer, alleen NL | 1 nieuwe `EBAY_DE`-offer + 1 verbetering (run 500) | DE-koopbaar |
| `96400031600` | 5 offers, alleen NL | 1 nieuwe `EBAY_DE`-offer + 1 verbetering (runs 500, 515) | DE-koopbaar |
| `11191628915` | 1 offer, alleen NL | 1 nieuwe `EBAY_DE`-offer + 1 verbetering (runs 500, 515) | DE-koopbaar |
| `92272160600` | 1 offer, alleen NL | 1 nieuwe `EBAY_DE`-offer + 1 verbetering (runs 500, 515) | DE-koopbaar |
| `00009975523` | 1 offer, NL+DE koopbaar | 1 nieuwe offer + 1 verbetering (runs 500, 515) | DE-koopbaar, nieuwer bewijs |
| `00007047400` | 1 offer, NL+DE koopbaar | 1 nieuwe offer + 1 verbetering (runs 500, 515) | DE-koopbaar, nieuwer bewijs |
| `11060291210` | 1 offer, NL+DE koopbaar | 1 nieuwe offer + 1 verbetering (runs 500, 515) | DE-koopbaar, nieuwer bewijs |

## 4. Herstelpublicatie via bestaande releaseprocedure

- Herstel gebruikt de bestaande workflow `.github/workflows/dual-market-expansion.yml` met `recover_run_ids=50082599021,50265779220,50477106541,50636552915,50762641525,51099797347,51288684707,51547521458`, mode `RECOVERY` (`skip_live_api=true`) en `create_pr=true`.
- Geen live eBay-calls: recovery downloadt de acht `dual-market-report-<run_id>`-artefacten (deze zijn na 31-12 niet meer gegarandeerd beschikbaar), merge't add-only en recency-veilig, maakt een PR met alleen werkelijk nieuwe/verbeterde resultaten, en publiceert volgens het releaseprotocol.
- De workflow importeert nu ook `EBAY_DAILY_RUN_OUTCOME.json` uit het artefact in het ledger (`scripts/import_failed_ebay_run_outcomes.mjs`), zodat toekomstige mislukte runs herstelbaar en zichtbaar blijven.
- **Uitkomst recovery-dispatch:** run `51690205322` (workflow_dispatch op `main` `ef37c8bc`, 2026-12-24T23:58:32Z) — mode `RECOVERY`, `skip_live_api=true`, `budget=0`, acht run-ID's, **succesvol afgerond 00:07:07Z met 0 live eBay-calls**.
- **Herstel-PR #503:** head `043dae6f926e86bce3aae4f0e8fa247a35e00f35`, CI 10/10 groen, squash `7621c2864fb6955b5d7ad76bd18fe11657bd51c9`, gemerged 2026-12-25T00:04:32Z. Repo-verificatie op de PR-head: 12.794→**12.821** offers, **+27** ACTIVE `EBAY_DE`, **0 verwijderd**, 845 gewijzigde records, **0 DE-bewijsverlies**, **0 NL-bewijsverlies**; prioriteit-8 alle 8 met DE-bewijs en DE-affiliate-URL; ledger 12 records (8 FAILED + recovery-record `51690205322` met `live_api_calls: 0`).
- **Productievalidatie na deploy (00:06:34Z, commit `7621c286`):** 00:06:50Z: 18.904 ACTIVE (Amazon 3.600 / eBay 15.304), 8.426 unieke koopbare onderdelen, NL 7.731, DE **4.541** (+24), beide markten 3.846 (+24), NL-only 3.885 (−24), DE-only 695; eBay monitor: 15.304 ACTIVE / 13.835 published_direct / 7.121 uniek / 6.351 gepubliceerd uniek; EBAY_DE **4.598** (+27) / EBAY_NL 9.237 (ongewijzigd). Alle 8 prioriteitsonderdelen: NL- en DE-pagina HTTP 200; DE-pagina `/de/ersatzteil/<nr>/` toont een `mkrid=707`-kooplink (8/8), NL-pagina toont NL-kooplinks (2–9 per pagina). Database Monitor `/database-monitor/` HTTP 200 toont `EBAY_DAILY_RUN_FAILED` (venster 24-12, `FAILED_BEFORE_PUBLICATION`, API-verbruik onbekend/null) en 8 mislukte dagruns in het ledger.
- **Noot:** herstel-PR #503 verwijdert daarnaast drie oude run-gebonden bestanden (`DUAL_MARKET_REPORT.json`, `DAILY_COMMERCIAL_REPORT.md`, `COMMERCIAL_SEARCH_QUEUES.json`); de volgende commerciële dagrun schrijft deze opnieuw. De aanbiedingen zelf zijn add-only en recency-veilig samengevoegd.

## 5. Dagrun 25 december en autonome groei

- **Stand 2026-12-25 00:09 UTC:** de geplande dagrun van 25-12 08:30 UTC bestaat nog niet. De enige run van de dual-market-workflow sinds 24-12 08:39Z is de handmatige recovery-dispatch `51690205322` (0 live calls). Status: `PENDING_NOT_YET_OBSERVABLE` (`output/wave10j/wave10j_dayrun_25dec_measurement.json`).
- **Trigger/run-ID:** nog niet van toepassing. **Geen dubbele of geforceerde commerciële batch gestart.**
- **Vijf wachtrijen:** de productiecode is via de nieuwe gesimuleerde regressietest bewezen voor alle vijf wachtrijen (`NO_BUY_LINK`, `NO_DE_LINK`, `NO_NL_LINK`, `CANDIDATE_MISSING_EVIDENCE`, `EXTRA_OFFER`), inclusief NL/DE delivery-filters, `getItem`, quota-endpoint en lokale mock-endpoints. Live meting van de 25-12-run volgt op 25-12 na 08:30 UTC.
- **Werkelijk API-verbruik:** recovery-run `51690205322` **0 calls** (mode `RECOVERY`, succesvol); 25-12 nog onbekend (`null`, niet 0); de acht mislukte runs van 17–24 december blijven `null`; historische runs 14–16 december: 206 / 200 / 200 calls.
- **Productiestand vóór herstelpublicatie (24-12 23:46Z, commit `cd1ac825`):** 18.877 ACTIVE (Amazon 3.600 / eBay 15.277), 8.426 unieke koopbare onderdelen, NL 7.731 / DE 4.517, beide 3.822, NL-only 3.909, DE-only 695; GSC-prioriteitsdekking en dispatcherstatus in `output/wave10j/wave10j_production_snapshot.json`; Render-dispatcher staat uit (`DISPATCHER_DISABLED`).

## 6. Voorkomen van herhaling

### 6.1 Regressietest vijf wachtrijen + crash

`tests/wave10j_queues_simulated.test.js` (geregistreerd in `tests/run_current_production_tests.js`):

1. Start de echte CLI `scripts/dual_market_affiliate_expansion.mjs --live` als subprocess met `EBAY_OAUTH_TOKEN_ENDPOINT`, `EBAY_BROWSE_API_ENDPOINT`, `EBAY_ITEM_ENDPOINT` en `EBAY_RATE_LIMIT_ENDPOINT` naar een lokale `127.0.0.1`-mockserver. De test controleert dat alle vijf wachtrijen gevuld en daadwerkelijk uitgevoerd worden, dat NL- en DE-delivery-filters en `getItem` worden aangeroepen, dat alleen lokale endpoints worden gecontacteerd en dat bestaande offers behouden blijven. Geen live eBay-calls.
2. Simuleert een crash (SIGTERM) terwijl de tweede `getItem`-lookup in flight is, vlak na een geaccepteerde Duitse offer. De test controleert dat de gevonden offer + DE-bewijs atomair op schijf staan, dat `coverage.json` en `COMMERCIAL_SEARCH_QUEUES.json` geldig zijn en dat er geen afgerond rapport is geschreven.

### 6.2 Crashpersistentie

`scripts/dual_market_affiliate_expansion.mjs`: `persistCoverageAndQueues()` schrijft `coverage.json` en `COMMERCIAL_SEARCH_QUEUES.json` atomair (tmp + rename); `checkpointState()` flusht gewijzigde offers via `saveEbayOfferStore` en de queues/coverage; `maybeCheckpoint()` draait bij ≥25 gewijzigde offers, na 30 seconden of geforceerd aan het einde van een fase; `SIGTERM`/`SIGINT`-handlers flushen en beëindigen met code 143; `main().catch` roept het checkpoint ook aan. Een gecrashte run schrijft geen `DUAL_MARKET_REPORT.json`, zodat onbekend API-verbruik niet als afgerond getal wordt opgeslagen.

### 6.3 Database Monitor

`src/databaseMonitor.js` en `src/components/DatabaseMonitorTemplate.js`: `collectCommercialHealthSnapshot` geeft `failed_runs_total`, `last_failed_run` en `recent_failed_runs` (met `live_api_calls: null` als onbekend), alert `EBAY_DAILY_RUN_FAILED` bij een mislukte run in het huidige venster en `EBAY_DAILY_FAILED_RUNS_IN_LEDGER` als er oudere mislukte runs in het ledger staan. De eBay-kaart toont het aantal mislukte dagruns, de laatste en een compacte lijst per venster/run/reden/API-verbruik. De acht historische FAILED-records zijn in `data/affiliate/ebay_daily_run_ledger.json` hersteld met exacte `recorded_at` en `live_api_calls: null`.

### 6.4 Onbekend API-verbruik nooit nul

`scripts/record_ebay_daily_run_outcome.mjs`: alleen een volledige telemetriedriple (`search_calls`, `get_item_calls`, `get_items_calls`) telt als som; een gedeeltelijk of leeg `api_telemetry`-object valt niet terug op de placeholder `execution.api_calls` (vaak 0) en levert `live_api_calls: null`. Alleen een volledig ontbrekende legacy-telemetrie gebruikt `execution.api_calls` als fallback. `tests/wave10j_recovery_safety.test.js` borgt partieel → `null` en volledig → som.

### 6.5 Quotum en overige borging

- Limiet ongewijzigd: 5.000 dagquotum, 400 reserve, 1.400 batchmaximum.
- Recovery-precedence in `evaluateDailyRunGuard`: expliciete `recover_run_ids` wint van `skip_live_api` en `auditOnly` en geeft altijd `mode: RECOVERY`, `skip_live_api: true`, `reason: RECOVERY_ONLY_NO_LIVE_API`.
- Herstel van bestaande resultaten vereist geen nieuwe commerciële batch: recovery leest alleen artefacten en dedupliceert lokaal; de workflow slaat de live expansion-stap over.
- `EbayBrowseApiClient` heeft optionele endpoint-overrides (defaults blijven de officiële eBay-URL's) voor de gesimuleerde regressietest.
- `tests/wave10j_recovery_safety.test.js` test daarnaast recency-merge (geen downgrade), recovery-precedence, null-telemetrie en monitorzichtbaarheid.

## 7. Amazon-bewijsverrijking

Bron: `output/wave10j/wave10j_amazon_evidence_enrichment.json`, gegenereerd door `scripts/wave10j_amazon_evidence_enrichment.mjs`.

| Scope | Rijen | Onderdelen |
|---|---:|---:|
| NEEDS_EVIDENCE zonder Amazon-dekking (primair) | 147 | 56 |
| Daarbinnen zonder enige koopoptie (eerst) | 28 | 14 |

- **Merkenbewijs:** 115/147 rijen hebben merkenbewijs (28 zonder; waarvan 27 titelvermelding STIHL als onbevestigd aanknopingspunt, 1 ontbreekt); binnen de 28 no-buy-rijen 27/28 merkenbewijs.
- **Onderdeelidentiteitsbewijs:** 147/147 rijen (100%) hebben catalogus-, fitment- of documentbewijs; 146 rijen hebben fitmentmodellen, 1 rij officiële onderdeelsdocumentatie (`42410074100`), 0 documentary fitments/supersessies voor deze 56 onderdelen, 1 rij met registerwaarneming.
- **Archiefherstel:** 93 rijen hebben gedateerde same-ASIN-archiefvelden hersteld (waarvan 16 in de no-buy-prioriteit); geen ongedateerd bewijs gebruikt.
- **Leveringsbewijs:** 115 rijen NL-levering bevestigd (16 in no-buy); **0 rijen DE-levering** — ontbrekend DE-bewijs wordt niet uit NL of marketplace-default afgeleid. 32 rijen missen nog NL-levering.
- **Alternatieve ASIN's:** 121 rijen met 416 alternatieve ASIN's (37 nieuw toegevoegd uit register en sibling-handoffrijen); binnen no-buy 13 rijen / 85 alternatieven (16 toegevoegd).
- **Open velden na verrijking:** MPN nog 146/147 open, GTIN 139, onafhankelijke evidence-URL 81, NL-levering 32, DE-levering 147, merk 32. Deze blijven expliciet open voor Agent 1; een ontbrekende onafhankelijke ASIN-vermelding is geen afkeuringsreden.
- **Beleid:** geen Amazon Creators API, geen Amazon API-call, geen matchingregelwijziging, geen activatie; Compatibility First, Activation First, Route A/B/C en Two-Gate ongewijzigd; Agent 1 blijft eigenaar van Amazon-activatie.

## 8. Afzonderlijke rapportage

| Vraag | Gemeten resultaat |
|---|---|
| Herstelde aanbiedingen uit oude runs | **27** nieuwe ACTIVE `EBAY_DE`-offers (26 onderdelen) t.o.v. main `cd1ac825`, na deduplicatie van 169 ruwe toevoegingen over 8 runs (116 dubbelen); 0 verwijderd. **Gepubliceerd** via recovery-PR #503 (squash `7621c286`); productie: eBay ACTIVE **15.277→15.304 (+27)**, EBAY_DE **4.571→4.598 (+27)**. |
| Nieuwe aanbiedingen uit de actuele dagrun | **0 gemeten**: dagrun 25-12 is om 00:09Z op 25-12 nog niet uitgevoerd (`PENDING_NOT_YET_OBSERVABLE`, cron 08:30Z); alleen de handmatige recovery-run met 0 calls is uitgevoerd; geen dubbele/geforceerde batch. |
| Verbeterde verzendbewijzen | **717** bestaande offers in de repositorystore: 638 nieuwere DE-bewijzen, 79 nieuwe DE-bevestigingen, 81 nieuwe DE-affiliate-URL's, 12 nieuwere NL-bewijzen, 17 nieuwe NL-affiliate-URL's; 845 gewijzigde records totaal, 0 DE/NL-bewijsverlies. Run 500: 615 NL-offers met DE-bewijs (593 nieuwer, 22 nieuw bevestigd). Productie: persistent merge uitgevoerd; exact aantal overgenomen bewijsverbeteringen is niet via de publieke API uitleesbaar. |
| Nieuwe unieke koopbare onderdelen | Productie: **0 nieuwe unieke koopbare onderdelen** (8.426 blijft gelijk; alle nieuw DE-koopbare onderdelen waren al NL-koopbaar), maar **+24 nieuw DE-koopbare onderdelen** (4.517→4.541) en **beide markten +24** (3.822→3.846). Repositorystore: **+11 DE-koopbare onderdelen** (3.247→3.258), 0 nieuw NL/any. Prioriteit-8: **8/8** DE-pagina's met zichtbare DE-kooplink. |
| Extra GSC-dekking | **0 gemeten** in deze wave; GSC-prioriteitsdekking in productie is 20/20 modellen met pagina, onderdelen en koopoptie; dagrun 25-12 nog niet uitgevoerd. |
| Werkelijk API-verbruik | Recovery-run `51690205322`: **0 calls** (mode RECOVERY, succesvol afgerond); dagrun 25-12: onbekend (`null`, nog niet uitgevoerd); acht mislukte runs 17–24 dec: `null`; historisch 14–16 dec: 206/200/200. |
| Bewezen live commerciële groei | **Herstelgroei live bewezen:** productie 00:06:50Z **18.877→18.904 ACTIVE (+27)**, eBay **15.277→15.304**, EBAY_DE **4.571→4.598 (+27)**, DE-koopbaar **4.517→4.541 (+24)**, beide markten **3.822→3.846 (+24)**, 8/8 prioriteitsonderdelen met DE-kooplink op de DE-productpagina. Unieke koopbare onderdelen blijven 8.426 (0 nieuw uniek); Amazon ongewijzigd 3.600; geen groei uit de nog niet uitgevoerde dagrun 25-12 geclaimd. |

## 9. Tests, bewijs en open punten

- **Lokale tests:** `tests/wave10j_queues_simulated.test.js` 2/2 groen; `tests/wave10j_recovery_safety.test.js` 4/4 groen; `tests/phase85_ebay_store_merge.test.js` 5/5 groen; `tests/wave10g_commercial_growth.test.js`, `tests/wave10i_commercial_production_acceptance.test.js`, `tests/dual_market_expansion.test.js`, `tests/wave10f_dispatcher_acceptance.test.js`, `tests/wave10b_continuous_commercial_growth.test.js` groen; `npm run test:gate` groen (7/7); `node --check` en `git diff --check` groen.
- **Bekende, niet-door-Wave-10J-veroorzaakte lokale testafwijkingen:** `tests/phase125_dual_market_wave5.test.js` test 4 verwacht de oude hardcoded repositorystore `11381`, terwijl main inmiddels 12.794 ACTIVE bevat; `tests/wave10a_autonomous_commercial_growth.test.js` test 1 verwacht `should_run: true` voor een mislukte run zonder ledger, terwijl de bestaande fail-closed guard (`GUARD_RUN_FAILED_WITHOUT_LEDGER`) `false` geeft. Beide tests staan niet in `tests/run_current_production_tests.js`.
- **CI en release:** code-PR #502 CI run `51689296795` **10/10 groen**; herstel-PR #503 **10/10 groen**; main CI run `51689959922` op `ef37c8bc` **SUCCESS**; recovery-run `51690205322` **SUCCESS** (00:07:07Z).
- **Open punten:** (1) dagrun 25-12 08:30 UTC moet nog worden waargenomen; (2) Render-dispatcher blijft `DISABLED (DISPATCHER_DISABLED)`; (3) 147 Amazon NEEDS-rijen / 56 onderdelen hebben nog geen Amazon-dekking; DE-levering ontbreekt bij alle 147; Agent 1 beslist over activatie; (4) recovery-PR #503 heeft drie oude run-gebonden outputbestanden verwijderd die de volgende dagrun opnieuw genereert.
- **Deliverables:** `output/wave10j/wave10j_recovery_publication.json`, `output/wave10j/original_artifacts/`, `output/wave10j/original_release_artifacts/`, `output/wave10j/wave10j_original_artifacts_manifest.json`, `output/wave10j/wave10j_run_recovery_analysis.json`, `output/wave10j/wave10j_recovery_union.json`, `output/wave10j/wave10j_lost_offers_recovery.json`, `output/wave10j/wave10j_amazon_evidence_enrichment.json`, `output/wave10j/wave10j_dayrun_25dec_measurement.json`, `output/wave10j/wave10j_api_usage.json`, `output/wave10j/wave10j_production_snapshot.json`.
