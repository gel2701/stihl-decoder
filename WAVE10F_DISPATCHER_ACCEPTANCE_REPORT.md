# Wave 10F — Production Dispatcher Acceptance & Commercial Growth

**Datum:** 2026-12-15
**Agent:** Agent 2 (Wave 10F)
**Uitgangspunt:** `main` op `98fa8fc759351d0c1bdd8dca74647a7bf88e4c15`
**Productie:** <https://www.stihldecoder.nl>
**Gemeten productiestand:** 2026-12-15 02:19Z — Amazon **3.595** (NL 1.638 / DE 1.957), eBay **13.650**, unieke koopbare onderdelen NL **7.546**, DE **3.755**, overlay **149** met `overlay_rejected: 0`.

---

## 1. Samenvatting

1. **De dispatcherfouten zijn hersteld.** De GitHub REST-vorm (`id`, `created_at`) en de CLI-vorm (`databaseId`, `createdAt`) worden centraal genormaliseerd. Het dagrun-ledger is de leidende bron: een voltooide commerciële batch blokkeert, een audit-, overgeslagen of herstelrun niet, een mislukte run vóór API-verbruik krijgt één begrensde herkansing en een mislukte run ná API-verbruik of een openstaande publicatie krijgt geen nieuwe API-calls. Het herstel van een openstaande publicatie gebeurt zonder live API-calls en is op twee pogingen per venster begrensd.
2. **De dispatcher is betrouwbaarder geworden.** Elke dispatchpoging wordt vóór de POST vastgelegd op de persistente schijf, gelijktijdige ticks kunnen niet dubbel dispatchen, een tweede scheduler-start wordt geweigerd, en timeouts, 401, 403, 429, 5xx, netwerkfouten en ongeldige responses falen dicht met een foutcategorie in plaats van een dispatch.
3. **De Database Monitor toont de dispatcher.** Ingeschakeld of uitgeschakeld met reden, laatste dispatchpoging, laatste succesvolle commerciële batch, volgende geplande controle, actueel quotumvenster, herstelstatus, nieuwe ACTIVE-aanbiedingen en nieuwe unieke koopbare onderdelen NL en DE. Alleen whitelisted velden; geen token, geen ruwe fouttekst, geen URL's.
4. **Commercieel is de meting vernieuwd** met de actuele gezamenlijke dekking: 10.934 catalogusonderdelen zonder enige kooplink, 2.888 koopbare onderdelen zonder Duitse kooplink, 1.452 GSC-gatonderdelen, 168 onderhoudsonderdelen, 538 reparatieonderdelen, 0 servicekits. De querylijst `output/wave10f/wave10f_first_buy_part_queue.json` staat klaar en de dagrun gebruikt die lijst als eerste DE-gapvolgorde.
5. **De productieconfiguratie ontbreekt.** Na de deploy (03:19Z, commit `21ac072`) meldt `/api/database-monitor/coverage.json`: `dispatcher.enabled: false`, `disabled_reason: DISPATCHER_DISABLED`. `EBAY_DAILY_DISPATCH_ENABLED` staat dus niet op `true` op Render; zolang de vlag uit staat, is de tokenstand niet zichtbaar. De eigenaar moet beide variabelen zetten. Er is daarom geen autonome dispatch bewezen en er is geen nieuwe eBay-aanbieding of kooplink bijgekomen.

---

## 2. Herstelde dispatcherfouten (§2A)

| Fout | Bewijs vóór de correctie | Correctie |
|---|---|---|
| REST-runs werden niet herkend | De GitHub-runs-API levert `id` en `created_at`; `evaluateDispatchWatchdog` las alleen `databaseId` en `createdAt`. Elke REST-run viel daardoor buiten het venster en een venster met een voltooide run leek leeg | `normaliseWorkflowRun()` en `normaliseWorkflowRuns()` in `src/affiliate/EbayDispatchWatchdog.js` accepteren beide vormen, plus de wrapper `{ workflow_runs: [...] }` en de CLI-array. De beslissing werkt alleen op de genormaliseerde vorm |
| Ongeldige API-respons leek op "geen runs" | De oude dispatcher deed `Array.isArray(payload?.workflow_runs) ? payload.workflow_runs : []`; een foutobject zonder `workflow_runs` gaf dus een lege lijst en zou een commercieel dispatch starten | De dispatcher eist een object met een `workflow_runs`-array. Alles anders is `INVALID_RESPONSE`, faalt dicht en er volgt geen POST |

Regressietests gebruiken een representatieve REST-response (`total_count`, `workflow_runs` met `id`, `created_at`, `status`, `conclusion`, `event`, `display_title`) en een representatieve CLI-response (`databaseId`, `createdAt`, `displayTitle`). Beide geven dezelfde beslissing; een voltooide REST-run in het venster geeft `WINDOW_ALREADY_HAS_RUN` en nul POST's.

---

## 3. DailyRunLedger als leidende bron (§2B)

`evaluateDispatchWatchdog()` leest nu het venster uit het bestaande `DailyRunLedger`. De bestaande uitkomsttaxonomie (`EBAY_DAILY_RUN_OUTCOMES`) blijft ongewijzigd; er is geen tweede ledger.

| Situatie in het venster | Ledger / run | Beslissing | Dispatch |
|---|---|---|---|
| Voltooide commerciële batch | `COMMERCIAL_RUN_COMPLETED` of `COMMERCIAL_RUN_COMPLETED_NO_NEW_OFFERS` | `WINDOW_COMMERCIAL_COMPLETED` | geen |
| Audit-only | `AUDIT_ONLY` | `AUDIT_ONLY_RETRY` | commercieel, binnen het vensterbudget |
| Overgeslagen run | `SKIPPED` of `conclusion: skipped` | `SKIPPED_RUN_RETRY` | commercieel, binnen het vensterbudget |
| Artefactherstel | `RECOVERY_ONLY` (verbruikte geen API-calls) | `RECOVERY_ONLY_RETRY` | commercieel, binnen het vensterbudget |
| Mislukt vóór API-verbruik | `FAILED` met `live_api_calls: 0` | `FAILED_BEFORE_API_RETRY` | commercieel, hoogstens 2 per venster en met 15 minuten cooldown |
| Mislukt ná API-verbruik | `FAILED` met `live_api_calls > 0` | `FAILED_AFTER_API_USE` | geen |
| Mislukt zonder API-bewijs | `FAILED` met `live_api_calls: null` | `FAILED_WITHOUT_API_EVIDENCE` | geen |
| Publicatie in afwachting | `RELEASE_PENDING` of `PUBLICATION_FAILED` | `PUBLICATION_RECOVERY_WITHOUT_LIVE_API` | **alleen herstel**: `budget=0`, `skip_live_api=true`, `recover_run_ids=<run_id>`, `force_run=false` |
| Herstel al twee keer geprobeerd | 2 hersteldispatches in het venster | `RECOVERY_LIMIT_REACHED` | geen |
| Openstaande publicatie zonder run-id | `run_id` leeg | `RECOVERY_NO_RUN_ID` | geen |
| Geen ledgerrecord, geslaagde geplande run | run `success` in het venster | `WINDOW_ALREADY_HAS_RUN` (bootstrap, faalt dicht) | geen |
| Geen ledgerrecord, mislukte of geannuleerde run | run `failure` / `cancelled` | `RUN_FAILED_WITHOUT_LEDGER` / `RUN_CANCELLED_WITHOUT_LEDGER` | geen (verbruik onbekend) |
| Geen ledgerrecord, alleen audit- of overgeslagen run | titel `audit`/`skip_live_api`, of `conclusion: skipped` | `AUDIT_ONLY_RETRY` / `SKIPPED_RUN_RETRY` | commercieel, begrensd |
| Geen enkele run in het venster | leeg | `NO_RUN_IN_WINDOW` | commercieel, begrensd |

Aanvullend in `.github/workflows/dual-market-expansion.yml`: een mislukking vóór de publicatiestap wordt nu als `FAILED` vastgelegd, met `live_api_calls=0` wanneer de expansiestap niet eens gestart is. Zo kan de dispatcher een mislukking vóór API-verbruik echt onderscheiden van een mislukking daarna. Een mislukking nadat de uitkomst al vastgelegd was (bijvoorbeeld een testfout) laat die uitkomst staan.

**Dubbele batches.** Een commercieel dispatch blijft begrensd op 2 per venster (de eerste plus één veilige herkansing). Herstel is begrensd op 2 per venster en kost geen API-calls. Tussen twee pogingen zit altijd 15 minuten cooldown, ook na een herstart. De bestaande `concurrency`-groep van de dagrun en de bestaande guard blijven daarnaast hun werk doen.

---

## 4. Dispatcherbetrouwbaarheid (§2C)

| Controle | Gedrag | Bewijs |
|---|---|---|
| Gelijktijdige ticks | Een tweede tick tijdens een lopende tick krijgt `TICK_IN_PROGRESS` en doet geen netwerkoproep | test met twee gelijktijdige `runDispatcherTick`-aanroepen: één POST |
| Dubbele scheduler-start | `startEbayDailyDispatchScheduler` weigert een tweede start in hetzelfde proces (`ALREADY_STARTED`) | test |
| Dubbele dispatch door GitHub én Render | Beide triggers gebruiken dezelfde beslissing en hetzelfde ledger; de dispatchpoging wordt vóór de POST als `IN_FLIGHT` opgeslagen en de cooldown blokkeert een tweede poging binnen 15 minuten | tests voor persistentie, herstart en cooldown |
| Timeout | `AbortController` met standaard 15 s (`EBAY_DAILY_DISPATCH_TIMEOUT_MS`); afloop wordt `TIMEOUT` en faalt dicht | test |
| 401 | `AUTH_TOKEN_INVALID`; `token_status` wordt `INVALID_OR_EXPIRED` | test |
| 403 | `FORBIDDEN`, of `RATE_LIMITED` bij `x-ratelimit-remaining: 0` | test |
| 429 | `RATE_LIMITED` | test |
| 5xx | `SERVER_ERROR` | test |
| Ongeldige JSON of payload | `INVALID_RESPONSE`; geen POST | test |
| Netwerkfout | `NETWORK_ERROR` | test |
| Dispatch-POST mislukt | `last_attempt_status: FAILED`, `commercial_dispatches` blijft 0, opnieuw proberen pas na de cooldown | test |
| Herstart van de Render-service | De status staat op de persistente schijf (`<affiliate data dir>/ebay_daily_dispatcher_state.json`, op Render `/var/data/affiliate/`). Een niet-schrijfbare locatie laat de tick gewoon doorlopen zonder de service te laten crashen | tests voor herstart en schrijffout |
| Tokenverloop | `token_status` wordt zichtbaar in de monitor zonder het token zelf; een verlopen token dispacht niet | test |
| Geheimen | Token staat nooit in het rapport, de status of de state-file | tests controleren rapport, state-file en publieke status op de tokenwaarde |

**Veiligheidsreserve.** Een commercieel dispatch gebruikt `budget=1400` met `force_run=false`; dat is ruim onder 5.000 − 400. De dagrun zelf past daarnaast `allocateDailyWorkflowBudget()` toe met `DEFAULT_SAFETY_QUOTA_RESERVE = 400`. Een hersteldispatch gebruikt `budget=0` en `skip_live_api=true`. Er is geen nieuwe betaalde infrastructuur gebruikt.

---

## 5. Productieacceptatie (§3)

Gecontroleerd in productie op **2026-12-15 03:19Z** op commit `21ac0725b87d7cea2e47e86e767f9e8b7fedd36d` via `/api/database-monitor/coverage.json` (`commercial_engines.dispatcher`) en `/database-monitor/` (HTTP 200, blok `data-ebay-dispatcher` aanwezig).

| Instelling op Render | Nodig | Stand in productie |
|---|---|---|
| `EBAY_DAILY_DISPATCH_ENABLED` | `true` | **ontbreekt / niet `true`**: `enabled: false`, `disabled_reason: DISPATCHER_DISABLED` |
| `EBAY_DAILY_DISPATCH_TOKEN` | GitHub-token met `actions: write` op deze repository | **niet zichtbaar zolang de vlag uit staat** (`token_status: null`); beide variabelen zijn nodig |
| `EBAY_DAILY_DISPATCH_INTERVAL_MINUTES` | optioneel, standaard 30 | niet nodig |
| `EBAY_DAILY_RUN_LEDGER_PATH` | optioneel, standaard de ledger in de repository | niet nodig |
| `EBAY_DAILY_DISPATCH_TIMEOUT_MS` | optioneel, standaard 15000 | niet nodig |

De monitor toont `commercial_engines.dispatcher` in `/api/database-monitor/coverage.json` en de dispatcherregels in `/database-monitor/`. De eigenaar kan daarmee zelf zien of de dispatcher aan staat, wat de laatste controle was en wanneer de volgende is. De productiestatus om 03:19Z: laatste controle `null`, volgende controle `null`, laatste poging `null`, commerciële batches in het venster `0`, herstelstatus `NOT_REQUIRED`. Dat is precies het verwachte gedrag bij een uitgeschakelde dispatcher.

De monitor toont `commercial_engines.dispatcher` in `/api/database-monitor/coverage.json`. De eigenaar kan daarmee zelf zien of de dispatcher aan staat, wat de laatste controle was en wanneer de volgende is.

**De volledige keten** (Render-dispatcher → GitHub workflow → GitHub App-preflight → eBay API → nieuwe kandidaten → Two-Gate → PR → CI → automatische merge → Render → zichtbare kooplinks) is in deze wave **niet in productie bewezen**. Er is geen dagrun gedispatcht door de Render-dispatcher. Voor de huidige peiling (02:19Z) is het venster van 15-12 nog niet begonnen (08:00Z) en is het vorige venster van 14-12 al verwerkt; de dispatcher start dan ook geen extra commerciële batch. Een handmatige inhaalrun is niet als bewijs van autonome werking gebruikt.

**Wat wel bewezen is:**

- De keten is in tests vastgelegd van begin tot eind van de beslissing: REST/CLI-runs, ledger-uitkomsten, begrensde hersteldispatches, cooldown, herstart, foutafhandeling en de publieke status (32 tests in de drie dispatcher-/watchdogbestanden, zie §8).
- In de bestaande productie-run van de dagrun (`output/dual-market/DUAL_MARKET_REPORT.json`, 14-12 12:06Z) werkte de GitHub App-preflight, de eBay Browse API, de kandidaten, de Two-Gate-poort en de PR-werkstroom. De automatische merge stopte toen op `node-contract-tests` (PR #382); die is daarna handmatig gemerged. De automatische merge is sindsdien niet opnieuw in een dagrun getest.
- De bestaande dagrun-guard leest hetzelfde ledger en laat een publicatieherstel zonder API-calls toe (`PUBLICATION_RECOVERY_WITHOUT_LIVE_API`), zoals al in Wave 10B getest.

---

## 6. Commerciële optimalisatie (§4)

Bron: `/api/database-monitor/coverage.json` en `/api/database-monitor/buyable-parts.json` om 02:27Z. Uitvoer: `output/wave10f/wave10f_growth_priorities.json`, `.md`, `wave10f_candidate_delivery.json` en `wave10f_first_buy_part_queue.json`. De bewijsrijen uit Wave 10D zijn ongewijzigd hergebruikt; niets is opnieuw geëxtraheerd en er zijn 0 eBay-calls gedaan in deze meting.

### 6.1 Dekking en eerste-koopgaten

| Gat | Onderdelen |
|---|---:|
| Catalogusonderdelen zonder **enige** directe kooplink | **10.934** |
| Koopbare onderdelen zonder **Duitse** kooplink | **2.888** |
| Koopbare onderdelen zonder Nederlandse kooplink | 1.659 |
| eBay zonder Amazon | 5.366 |
| Amazon zonder eBay | 1.473 |
| Beide providers | 707 |

### 6.2 Querylijst voor de dagrun (eigenaarorde)

| Kenmerk | Onderdelen |
|---|---:|
| In de wachtrij | 13.822 |
| Geen enkele kooplink | 10.934 |
| Wel NL, geen DE | 2.888 |
| GSC-prioriteitsmodel (1.452 gatonderdelen) | 1.452 |
| Onderhoudsonderdeel | 168 |
| Reparatieonderdeel | 538 |
| Officiële servicekit | 0 |

Grootste GSC-gaten: MS 362 (109), MS 261 (92), MS 201 (81), FS 90 (81), MS 880 (69). De dagrun (`scripts/dual_market_affiliate_expansion.mjs`) leest nu eerst `output/wave10f/wave10f_first_buy_part_queue.json` en valt anders terug op de Wave 10E-lijst. De lijst herordent alleen de bestaande DE-gapquery; hij voegt geen onderdeel toe en versoepelt geen poort.

### 6.3 Repositoryresultaat naast werkelijk live

| Niveau | Meting |
|---|---|
| **Repositoryrapport** van de laatste dagrun (14-12 12:06Z) | **87** eerste kooplinks (84 DE, 3 NL) bij **654** calls: **7,52 calls per eerste kooplink**, 133 per 1.000 calls |
| **Werkelijk live** (productie-API, 15-12 02:27Z) | **7.546** unieke koopbare onderdelen; NL **7.546**, DE **3.755** |
| Verschil sinds de meting van 00:27Z | uniek **+1**, NL **+1**, DE **0** — toe te schrijven aan Agent 1 (Fase 117, één eerste koopmogelijkheid), niet aan eBay |

Een repositoryresultaat telt pas als nieuwe koopmogelijkheid wanneer het na publicatie in de live dekking zichtbaar is. Voor eBay is dat deze wave **0**: er heeft geen dagrun gelopen.

---

## 7. Afstemming met Agent 1 (§6)

- Fase 117 is gelezen (`PHASE117_AMAZON_EVIDENCE_RECOVERY_GROWTH_REPORT.md`): 318 kandidaten opnieuw `READY` (Route B), 21 `amazon.de`-aanbiedingen geactiveerd via 22 eigenaarreleases, 1 nieuwe eerste koopmogelijkheid (`00009302247`), 1.014 merken aangevuld, 99 bestaande links gecontroleerd, 702 tegenstrijdige onderdelen blijven geblokkeerd.
- De 267 bewijsrijen uit Wave 10E zijn hergebruikt en opnieuw geleverd in `output/wave10f/wave10f_candidate_delivery.json` (zelfde formaat, 3 eBay-zonder-Amazon, 12 NL-zonder-DE). De verwerking daarvan blijft bij Agent 1.
- Amazon Compatibility First en Activation First zijn niet gewijzigd; `AmazonMatchingPolicy`, `TwoGateVerifier`, de eigenaarreleases en de overlay zijn niet aangeraakt. Een ontbrekende onafhankelijke ASIN-vermelding is door Agent 2 nergens als activeringsblokkade gebruikt.

---

## 8. Tests en release

| Check | Uitkomst |
|---|---|
| `node --check` op de gewijzigde modules | groen |
| `tests/wave10e_ebay_dispatch_watchdog.test.js` | 6/6 |
| `tests/wave10e_ebay_daily_dispatcher.test.js` | 6/6 |
| `tests/wave10f_dispatcher_acceptance.test.js` | 19/19 |
| `tests/wave10a_autonomous_commercial_growth.test.js` | 6/6 |
| `tests/wave10b_continuous_commercial_growth.test.js` | 13/13 |
| `tests/wave10e_growth_priority.test.js` | 7/7 |
| `npm run test:gate` | groen |
| `git diff --check` | schoon |

| Onderdeel | Waarde |
|---|---|
| Branch | `freebuff/3bf727302c64121fb383f69f` |
| Gewijzigde bestanden | `src/affiliate/EbayDispatchWatchdog.js`, `src/affiliate/EbayDailyDispatcher.js`, `src/affiliate/AffiliateStoragePaths.js`, `src/databaseMonitor.js`, `src/components/DatabaseMonitorTemplate.js`, `.github/workflows/dual-market-expansion.yml`, `scripts/dual_market_affiliate_expansion.mjs`, `scripts/wave10e_growth_priority_delivery.mjs`, `tests/wave10e_ebay_dispatch_watchdog.test.js`, `tests/wave10e_ebay_daily_dispatcher.test.js`, `docs/AGENT_COORDINATION.md` |
| Nieuwe bestanden | `tests/wave10f_dispatcher_acceptance.test.js`, `output/wave10f/*`, dit rapport |
| Release | PR #411, head `fd3c27d5c593aa9cc62736aa8b9c8b3070a99cab`, squash-merge `21ac0725b87d7cea2e47e86e767f9e8b7fedd36d`; CI groen (10 checks); geen bypass, geen Codex Review |
| Productie | 15-12 03:19Z: `/api/version` = `21ac072`, `/database-monitor/` HTTP 200 met het dispatcherblok, `/api/database-monitor/coverage.json` met `commercial_engines.dispatcher` |

---

## 9. Quotumgebruik

| Moment | eBay API-calls | Quotum |
|---|---:|---|
| Laatste dagrun (14-12 12:06Z) | 654 | 630 / 5.000 resterend |
| Wave 10F-meting en tests | **0** | ongewijzigd |
| Reserve van 400 calls | niet gebruikt | dispatchbudget 1.400, herstelbudget 0 |

---

## 10. Nieuwe ACTIVE-aanbiedingen en unieke koopbare onderdelen

| Meetpunt | 00:22Z (Wave 10E) | 03:19Z na deploy (Wave 10F) | Verschil | Door wie |
|---|---:|---:|---:|---|
| eBay ACTIVE-aanbiedingen | 13.650 | 13.650 | 0 | geen dagrun gelopen |
| Amazon ACTIVE-aanbiedingen | 3.574 | 3.596 | **+22** | Agent 1: +21 Fase 117, +1 Fase 118 |
| waarvan `amazon.nl` / `amazon.de` | 1.638 / 1.936 | 1.638 / 1.958 | 0 / +22 | Agent 1 |
| Runtime-overlay | 128 | 150, 0 afgekeurd | +22 | Agent 1 |
| Unieke koopbare onderdelen NL | 7.545 | 7.546 | **+1** | Agent 1, Fase 117 |
| Unieke koopbare onderdelen DE | 3.755 | 3.755 | 0 | — |
| Nieuwe unieke koopbare onderdelen door Agent 2 | — | — | **0** | geen eBay-publicatie in deze wave |

---

## 11. Resterende blokkades

1. **Productieactivering van de Render-dispatcher ontbreekt (bevestigd).** Productie 03:19Z: `enabled: false`, `disabled_reason: DISPATCHER_DISABLED`. De eigenaar moet op Render `EBAY_DAILY_DISPATCH_ENABLED=true` en `EBAY_DAILY_DISPATCH_TOKEN` zetten. Daarna toont de monitor `ENABLED` en volgt de eerste controle binnen 30 minuten. Zonder die variabelen is er geen autonome dispatch.
2. **Autonome keten nog niet waargenomen.** De eerstvolgende 08:30Z-run moet aantonen dat de Render-dispatcher dispatcht, de preflight slaagt, de dagrun publiceert, CI groen wordt en de automatische merge (die in PR #382 strandde) nu wel doorkomt. Geen handmatige run als bewijs.
3. **Geen beheerstoegang tot Render (B4).** De productieconfiguratie is alleen indirect te zien (monitorstatus); instellen kan alleen de eigenaar.
4. **10.934 catalogusonderdelen zonder kooplink en 2.888 zonder DE-kooplink**: de eBay-zoekopdracht per onderdeel blijft de enige route zonder nieuwe bron.
5. **Geen Creators API, SiteStripe-bestand of leveranciersfeed (B1–B3)**: geen nieuwe Amazon-ASIN's, GTIN's of MPN's; B5, B6 en B7 blijven open.
6. **Servicekits**: 0 onderdelen in de catalogus dragen een servicekit-sectie.
