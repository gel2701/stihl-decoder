# Wave 10M — Commercial Coverage Acceleration

**Status:** geïmplementeerd, gevalideerd, gemerged (PR #516, squash `709be59757f41b0c930e5f4331f8182a5b165380`) en live op productie sinds 2026-12-25T17:56:35Z. De autonome dagrun van 26-12 08:30 UTC en de volgende geplande DE-refresh zijn nog niet uitgevoerd in dit venster. Live commerciële groei in deze wave is daarom **0**; de primaire maatstaf blijft de eerstvolgende echte productierun.

## 1. Samenvatting

Wave 10M verhoogt de opbrengst per Browse-call zonder nieuwe infrastructuur of versoepelde gates:

1. **NO_BUY_LINK** krijgt een per-markt queryplan uit bestaande data (GSC-checkpoint met ongebruikte zoekvormen, bewezen supersessies, geldige GTIN's uit open kandidaten, NL/DE/EN-namen, official en compacte nummers) en herhaalt een vruchteloze query per markt nooit meer. DE gaat vóór NL; na DE-activatie in dezelfde ronde wordt NL overgeslagen. Elke poging wordt in `search_history.query_attempts` vastgelegd. De 40%-vloer, 5.000/400/1.400-limieten en alle gates blijven ongewijzigd.
2. **Prioriteit** volgt de opdracht: (1) gemeten GSC-deelvraag/impressies zonder kooplink, (2) onderhouds-/slijtagedelen (ook op onderdeelnaam, niet alleen fitmentsectie), (3) GSC-modeltier, (4) overige. Top-up na de fasebudgetten gebruikt weer de vaste commerciële volgorde in plaats van gemeten routeopbrengst.
3. **Duitse bewijsactualiteit**: refresh herhaalt nu de bewezen verkopersfilter (`sellers:{...}`) van een aanbieding, deferreert onderdelen die na alle varianten niets terugzagen drie dagen via duurzame `retry_state` in het refreshrapport (aanbiedingsrecords blijven byte-identiek), en neemt bij carry-over uitsluitend `EBAY_DE`-bewijs over. Het workflowbudget gaat van 1.200 naar 1.800 calls; 1.400 dagrun + 1.800 refresh = 3.200 < 4.600 bruikbare quotumruimte.
4. **Amazon zonder Creators API**: voor alle 14 prioriteitsonderdelen is per markt (Amazon.nl én Amazon.de) een concreet bewijspakket gemaakt met 52 archiefcandidaten, waarvan 22 ASIN's niet in de Wave 10K-lijst zaten. Agent 1 blijft eigenaar; er is niets geactiveerd of gemuteerd en ontbrekende onafhankelijke ASIN-verificatie is geen REJECTED.

## 2. Productiebaseline en dagrun 26-12

### Actuele productiebaseline (25-12-2026 17:23Z)

Bron: `https://www.stihldecoder.nl/api/database-monitor/buyable-parts.json` en `/api/version`.

- Productiecommit `01674b251e0a7faf99dd8f7f2d276add8efcaf59` (SERIAL-1, main), deployed 25-12 17:23:10Z; environment production, database connected/persistent (schema 4).
- **19.023 ACTIVE-aanbiedingen** (eBay 15.423 / Amazon 3.600), **8.436 unieke koopbare onderdelen**.
- **NL 7.733 / DE 4.647**; beide 3.944; NL-only 3.789; DE-only 703.
- eBay-unieke onderdelen 7.135; Amazon-unieke onderdelen 2.180; Amazon-register 3.579 aanbiedingen; 0 overlay-afwijzingen.
- Catalogus 18.480 onderdelen; **10.044 zonder enige kooplink**.
- Exact gelijk aan de laatst bekende stand in de opdracht (0 delta).

### Dagrun 26-12 08:30 UTC

- Status: **PENDING_NOT_STARTED_IN_OBSERVATION_WINDOW** (gecontroleerd 25-12-2026; de run valt buiten dit venster).
- Laatste ledgerrecord: `51758446258`, venster 25-12 08:00Z, `COMMERCIAL_RUN_COMPLETED` / `PUBLISHED` / PR #509, 1.341 calls, 127 nieuwe ACTIVE, 10 nieuwe unieke koopbare onderdelen (NL 2 / DE 8).
- Er is **geen tweede commerciële batch geforceerd**. De bestaande dagrun-guard en watchdog blijven actief; autonome trigger, API-verbruik, nieuwe ACTIVE/kooplinks, automatische PR/CI/merge/deploy, ledger-PUBLISHED en productiekooplinks van 26-12 zijn nog niet meetbaar en worden niet als gerealiseerd gerapporteerd.
- Bewijs: `output/wave10m/wave10m_dagrun_check.json`, `output/wave10m/wave10m_production_baseline.json`.

## 3. NO_BUY_LINK — diagnose en implementatie

### Diagnose van de 25-12-run (archief)

- `NO_BUY_LINK`: **581 calls / 291 onderdelen → 10 nieuwe unieke koopbare onderdelen** (NL 2 / DE 8); yield **0,0172** nieuwe unieke per call. 119 verrijkingen; 290 van 291 onderdelen deden zowel een NL- als DE-call op exact hetzelfde geformatteerde nummer (`xxxx xxx xxxx`).
- Alle 291 history-entries waren legacy zonder querygeschiedenis; **254** daarvan stonden in de Phase 139 GSC-workstock (319 onderdelen) en hadden daar al dezelfde formatted query in het checkpoint. 34 hadden een onderhoudsachtige naam.
- Beschikbare ongebruikte data: Phase 139 checkpoint `untried_queries`, 2.387 open kandidaten (723 onderdelen; 279 records met GTIN), 11 openbare bewezen supersessies, 279 documentaire fitments in de kennisbank-supplement, GSC-impressies/posities en 119 betrouwbare verkopers (≥10 distinct actieve onderdelen; o.a. `kubtec-performance*` 882, `newgardenstore` 628, `msg-parts` 598, `daltonsatvs` 575).
- First-party demand-endpoint gaf in de dry-run een timeout (`NOT_OBSERVABLE`, 0 signalen). De fallback blijft leeg; er zijn geen gebruikerssignalen verzonnen.

### Implementatie

- `src/affiliate/CommercialSearchQueues.js`:
  - `buildNoBuyLinkQueryPlan({partNumber, meta, market, history, maxQueries=2})` met strategievolgorde `checkpoint-untried`, `supersession`, `gtin` (alleen geldige GS1-checkdigit), `formatted`, `compact`, `stihl-compact`, `dashed`, `title-words` (DE-naam voor DE, NL/EN-naam voor NL).
  - Geen enkele poging wordt voor dezelfde markt herhaald; een markt met uitgeputte varianten levert een leeg plan en wordt overgeslagen. DE-pogingen blokkeren NL niet.
  - Onderdelen die voor beide markten uitgeput zijn, worden vóór de queue-limiet van 5.000 gefilterd (`skipped_exhausted_by_query_plan`), zodat zij geen queue-slot bezet houden.
  - `isMaintenanceOrWearName`, `commercialPartRank` met `demand_tier` (GSC-deelvraag/impressies → onderhoud/slijtage op naam of sectie → GSC-modeltier → rest), werkstockrang, impressies en gebruikersvraag.
  - Queue-entries bevatten `gsc_impressions`, `gsc_checkpoint`, `untried_queries`, `maintenance_wear`, `open_candidate_count/gtins`, `supersession_targets`, `kb_records` en `user_demand_score`.
- `scripts/dual_market_affiliate_expansion.mjs`:
  - Laadt workstock/checkpoint, catalogusnamen (NL/DE/EN), kennisbank-supplement, open-kandidaat-GTIN's, bewezen supersessies, optionele productie-demand en een betrouwbaarheidsindex van verkopers. De demand-fetch draait alleen op de productiehost (of expliciete `PRODUCTION_ANALYTICS_URL`); lokale/mock-snapshots doen geen extra request.
  - `runNoBuyLinkPhase`: DE eerst, NL overslaan na DE-activatie, max 2 queries per markt, queries in `search_history.query_attempts`, trust-first ordening van resultaten (betrouwbare verkoper, daarna titel/MPN-relevantie), bestaande activatie- en enrichmentpaden ongewijzigd.
  - Top-up: `topupOrder = [...queuePhaseOrder]` (vaste prioriteit in plaats van gemeten yield).
- Ongewijzigd: `NO_BUY_LINK_MINIMUM_SHARE=0.40`, 560 calls/280 kandidaten bij 1.400 budget, `NO_BUY_LINK_ESTIMATED_CALLS_PER_MARKET`-cap 2, quotum 5.000/reserve 400/batch 1.400, alle matching- en activatiegates.

### Offline queue-preview (PLAN_AND_AUDIT_ONLY, 0 eBay-calls)

Dry-run met de nieuwe code op de actuele data:

- `NO_BUY_LINK` 9.763 queued (5.000 in het venster; 281 recent overgeslagen), `NO_NL_LINK` 643, `NO_DE_LINK` 3.652, `CANDIDATE_MISSING_EVIDENCE` 677, `EXTRA_OFFER` 3.918.
- Nieuw in de NO_BUY-selectie: 265 GSC-prioriteitsonderdelen, 62 met gemeten deelvraag/impressies, **1.406 onderhouds-/slijtageonderdelen op naam**, 255 met open kandidaten, 61 met ongebruikte checkpoint-varianten.
- `route_performance.NO_BUY_LINK` van 25-12 blijft als gemeten archiefwaarde staan; de nieuwe selectie is nog niet live gemeten.

## 4. Amazon zonder Creators API — Agent 1 blijft eigenaar

- Afstemming: 14/14 prioriteitsonderdelen staan nog steeds zonder enige koopoptie op productie; **0 gemeten Agent 1-activaties** voor deze set. Het register heeft 4 blokkerende records: `41470074102`/`B09R1T6X4D` en `42410074100`/`B09R1T61KL` (beide SUSPENDED, 404) en `11330201200`/`B0FHH2DQKB` + `B0BL2N6L3G` (INCORRECT_MATCH_CONFIRMED wegens 46 mm Big Bore vs 44 mm catalogus).
- Nieuw bewijspakket `output/wave10m/wave10m_amazon_evidence_pack.json` (read-only, geen activatie, geen Creators API, geen matchingwijziging):
  - **52 concrete archiefcandidaten** voor de 14 onderdelen: **25 op Amazon.nl** (12 onderdelen) en **27 op Amazon.de** (11 onderdelen).
  - **22 ASIN's nieuw t.o.v. de Wave 10K-handover** (12 NL / 10 DE), o.a. `B0CLLT1FGD`, `B0FHH2DQKB`, `B0C1H6MR72`, `B0BTVZK5WK`, `B0F5PJ71FY`, `B0FG7K8LZ3`, `B0F6L6XRH7`, `B0FG7Y1RYF` (11330201200), `B0FHH2DQKB`/`B0F6L6XRH7`/`B0HPKR7JCP` (DE) en `B0H4QB86FG` (42827900301 DE).
  - 41 kandidaten hebben listing-MPN in titel/bullets waargenomen; 42 hebben OEM-cross-referenties in de bullets; 17 hebben een concrete archief-leveringstekst (NL-locale; ouder dan 30 dagen en niet actueel).
  - Per markt staan concrete bewijsacties: listing-MPN/GTIN controllen, levering NL/DE opnieuw meten (DE-locale voor DE; NL-locale archieftekst bewijst geen DE-levering), en voor onderdelen zonder archiefvermelding (`11480201205`, `48127106059` op NL; `00883421006`, `42410074100`, `61517042130` op DE) een gerichte zoekquery met OEM- en modelnamen.
  - Compatibility First, Activation First, Route A/B/C en Two-Gate zijn ongewijzigd; ontbrekende onafhankelijke ASIN-verificatie blijft geen REJECTED.

## 5. Duitse bewijsactualiteit — `evidence.de_refresh_runway`

- Waarschuwing bevestigd: eerste Duitse bewijs verloopt **2027-01-04T22:20:16Z**; runway **10 dagen** (drempel 14). Alleen `EBAY_DE`-recordbewijs telt.
- Stand 25-12: 4.704 bewijsrecords / 3.262 onderdelen; 4.330 vervallen binnen 28 dagen; 2.963 onderdelen (4.353 aanbiedingen) zijn due; 299 onderdelen nog ruim geldig. Bij 6 queries/onderdeel: 297 onderdelen/dag nodig, 109/dag houdbaar; 1.782 calls gepland; quotum 5.000/reserve 400 → 4.600 beschikbaar, dus toereikend.
- Oorzaak verspilling in de vorige archiefrun (branch `automation/de-evidence-refresh`, PR #265 open): 1.200/1.200 calls, 219 onderdelen gecheckt, 19 aanbiedingen vernieuwd, **200 onderdelen niet teruggezien** (1.181 van de 1.200 calls). 425 Duitse aanbiedingen (351 due-onderdelen) hebben een verkopersfilter in hun bewijs; de refresh stuurde `seller` niet mee.
- Implementatie:
  - `scripts/de4c_refresh_de_evidence.mjs`: `--previous-report`; `retry_state` in het rapport (niet op aanbiedingsrecords); onderdelen met `NOT_RETURNED`/`PARTIAL` worden 3 dagen uitgesteld en overgeslagen zolang `defer_until > now`; succes wist de retry-entry; `API_ERROR`/`RATE_LIMITED` deferren niet. `extractSellerScopedEvidence` + seller-gebonden queries (`seller-part`, `seller-previous`, `seller-title`) binnen de cap van 6, met `seller` mee naar de Browse-client.
  - `src/affiliate/DeEvidenceRefresh.js`: `mergeNewerGermanEvidence` neemt alleen `EBAY_DE`-records over; `EBAY_NL`-records worden nooit overgenomen of aangepast.
  - Workflow: standaardbudget **1.800** (was 1.200), leest het vorige rapport van de open refreshbranch en geeft `--previous-report` mee, meldt `parts_deferred` en `retry_state_parts`. `DE_REFRESH_AUTO_MERGE` blijft de expliciete opt-in. Een run zonder aanbiedingswijzigingen commit toch een gewijzigd refreshrapport (`retry_state`), zodat de deferral ook bij een vruchteloze run behouden blijft.
  - Geen bewijsdatum wordt verlengd zonder daadwerkelijk HTTP 200 `deliveryCountry:DE`-antwoord dat de listing teruggeeft; aanbiedingsvelden blijven ongewijzigd (`DE_EVIDENCE_FIELDS`).
- Quotumafstemming: dagrun max 1.400 + refresh 1.800 = 3.200 < 4.600 bruikbare ruimte; beide gebruiken dezelfde concurrency-groep `affiliate-ebay-quota-shared`.
- Projectie (geen live meting): de 200 niet-teruggeziene onderdelen van 25-12 zouden met de nieuwe deferral in de volgende run geen 1.181 calls meer kosten; 3 dagen deferral voorkomt herhaling zolang geen nieuw bewijs of nieuwe strategie beschikbaar is.
- PR #265 is **niet gemerged**: de branch bevat 156 `EBAY_NL`-records met oud bewijs. De volgende geplande workflowrun vanaf `main` overschrijft de branch met een schone `EBAY_DE`-refresh.

## 6. Meetbare resultaten per agent en markt

### Live productie in dit venster (25-12-2026)

| Agent | Nieuwe unieke koopbare onderdelen | Nieuwe ACTIVE-aanbiedingen | Eerste NL-links | Eerste DE-links | API-calls per nieuwe koopmogelijkheid | Automatisch aangevuld bewijs | Behoud bestaande aanbiedingen |
|---|---:|---:|---:|---:|---:|---:|---:|
| Agent 1 (Amazon) | 0 | 0 | 0 | 0 | n.v.t. (geen calls) | 0 | 14/14 prioriteitsonderdelen nog zonder koopoptie; 3.600 Amazon ACTIVE behouden |
| Agent 2 (eBay/dagrun) | 0 in dit venster | 0 in dit venster | 0 | 0 | n.v.t. (geen nieuwe batch) | 0 | 19.023 ACTIVE / 8.436 uniek / NL 7.733 / DE 4.647 behouden |
| **Totaal** | **0** | **0** | **0** | **0** | **n.v.t.** | **0** | **baseline exact behouden** |

### Archiefresultaat 25-12 (niet aan Wave 10M-code toegerekend)

| Route | Calls | Onderdelen | Nieuwe unieke koopbare | NL | DE | Calls per nieuwe unieke |
|---|---:|---:|---:|---:|---:|---:|
| `NO_BUY_LINK` | 581 | 291 | 10 | 2 | 8 | 58,1 |
| Gehele dagrun `51758446258` | 1.341 | — | 10 | 2 | 8 | 134,1 |

De dagrun leverde daarnaast 127 nieuwe netto ACTIVE-aanbiedingen (waarvan 106 eerste DE- en 2 eerste NL-links) en 119 verrijkingen.

### Offline/gepland in Wave 10M (niet als live groei geteld)

- NO_BUY-selectie: 1.406 onderhouds-/slijtageonderdelen en 62 vraagonderdelen bovenaan beschikbaar; 61 onderdelen met ongebruikte checkpoint-queries; 255 met open kandidaten; 0 eBay-calls in dry-run.
- Amazon: 52 concrete archiefcandidaten (25 NL / 27 DE), 22 nieuwe ASIN's, 14/14 onderdelen voorzien van minstens één marktkandidaat of gerichte zoekactie; 0 activaties.
- DE-refresh: 2.963 due-onderdelen in kaart, 1.782 geplande calls bij 1.800 budget, 3 dagen deferral en 425 seller-scoped aanbiedingen; 0 bewijsdata in deze wave verlengd.
- Dagrun 26-12 en volgende DE-refresh: gepland, nog niet uitgevoerd; resultaten worden na die runs gemeten.

## 7. Tests en validatie

- `node --check` op alle gewijzigde JS/MJS-bestanden: groen.
- `git diff --check`: groen (vóór commit gecontroleerd).
- Gerichte suites:
  - `tests/wave10m_commercial_coverage_acceleration.test.js`: **13/13**.
  - `tests/wave10j_queues_simulated.test.js`: 2/2 (alleen lokale mock-endpoints; geen analytics-request).
  - `tests/wave10l_measured_commercial_scaling.test.js`: 4/4.
  - `tests/de4c_german_durability.test.js`: 32/32.
  - `tests/wave10g_commercial_growth.test.js`: 6/6.
  - `tests/wave10h_live_commercial_acceleration.test.js`: 7/7.
  - `tests/wave10k_quota_guard.test.js`: 8/8.
- `npm run test:gate`: **7/7** groen (affiliate-consistentie 0 overtredingen, GTIN/Twee-Gate-gates groen).
- Dry-run `node scripts/dual_market_affiliate_expansion.mjs --dry-run`: exit 0, `PLAN_AND_AUDIT_ONLY`, 0 eBay-calls; gegenereerde queue-preview vastgelegd.
- Volledige GitHub CI op head `f969f5db`: run `51824346454`, **10/10 groen**; na merge op `main` `709be597` eveneens 10/10 groen. Geen Codex Review aangevraagd; de automatisch verschenen Codex-botbevindingen (2× P2) zijn verholpen (uitgeputte NO_BUY-plannen vóór limiet filteren; rapport-only `retry_state` committen).

## 8. Bestanden

- **Code:** `src/affiliate/CommercialSearchQueues.js`, `scripts/dual_market_affiliate_expansion.mjs`, `src/affiliate/DeEvidenceRefresh.js`, `scripts/de4c_refresh_de_evidence.mjs`.
- **Workflow:** `.github/workflows/de-evidence-refresh.yml`.
- **Tests:** `tests/wave10m_commercial_coverage_acceleration.test.js`, `tests/run_current_production_tests.js`.
- **Bewijs:** `output/wave10m/wave10m_production_baseline.json`, `wave10m_dagrun_check.json`, `wave10m_no_buy_link_acceleration.json`, `wave10m_no_buy_queue_preview.json`, `wave10m_de_evidence_runway.json`, `wave10m_amazon_evidence_pack.json`, dit rapport en registratie in `docs/AGENT_COORDINATION.md`.
- **Niet gewijzigd:** `data/affiliate/ebay_offers.json`, `data/affiliate/verified_amazon_registry.json`, Amazon-overlay, `TwoGateVerifier`, Route A/B/C, bestaande bewijsvoorwaarden, dagrun-ledger, quota/batch-limieten of de 40%-vloer.

## 9. Open punten en volgende meting

1. Autonome dagrun 26-12 08:30 UTC: valideer trigger, calls, nieuwe ACTIVE/kooplinks, PR/CI/merge/deploy, ledger-PUBLISHED en productiekooplinks; geen extra batch forceren.
2. Meet na die run de nieuwe NO_BUY_LINK-yield (nieuwe unieke koopbare per call) en de eerste GSC-/onderhoudsonderdelen.
3. Laat de volgende geplande DE-refresh vanaf `main` de schone `EBAY_DE`-branch schrijven en meet `items_refreshed`, `items_not_returned`, `parts_deferred` en `retry_state`; merge PR #265 niet.
4. Agent 1: gebruik het Amazon-bewijspakket voor de 14 onderdelen en meet nieuwe Amazon-activaties per markt; Agent 2 muteert Amazon niet.

## 10. Release- en productievalidatie

- **PR:** #516, head `f969f5dbbbaaf3576f4e93038e1c32f639b70e1e`, CI run `51824346454` 10/10 groen, squash-merge `709be59757f41b0c930e5f4331f8182a5b165380` om 2026-12-25T17:54:06Z.
- **Render-productie:** `/api/version` = `709be59757f41b0c930e5f4331f8182a5b165380`, environment `production`, branch `main`, database connected/persistent (schema 4), live waargenomen om **2026-12-25T17:56:35Z**.
- **Productiebuyable 17:56:47Z:** **19.023 ACTIVE** (eBay 15.423 / Amazon 3.600), **8.436 unieke koopbare onderdelen**, NL 7.733 / DE 4.647, beide 3.944, NL-only 3.789, DE-only 703, eBay-uniek 7.135, Amazon-uniek 2.180; coverage `discrepancy_parts: 0`, published = country union; GSC-prioriteit 20/20 buyable. **Delta t.o.v. baseline = 0** op alle velden; bestaande aanbiedingen exact behouden.
- **Geen dubbele batch:** ledger blijft 13 records, laatst `51758446258` (25-12 08:00Z, `COMMERCIAL_RUN_COMPLETED` / `PUBLISHED` / PR #509, 1.341 calls, 127 ACTIVE, 10 nieuwe unieke). De geplande run `51825315351` om 17:56:05Z op `709be597` eindigde `success` met alleen setup + idempotente dagrun-guard; alle commerciële stappen zijn `skipped`, **0 API-calls**. Dagrun 26-12 08:30 UTC is nog niet gestart.
- **DE-verificatie:** `de4_production_verification` 52/62 (exit 2; overige fouten zijn bestaande DE-sitemap/robots- en `DE_INDEX_APPROVED=false`-gates, niet door Wave 10M veroorzaakt); `de3_launch_readiness` exit 2 met alleen de bestaande `evidence.de_refresh_runway` (10 dagen) en `DE_INDEX_APPROVED=false`.
- **Bewijs:** `output/wave10m/wave10m_release.json`.
