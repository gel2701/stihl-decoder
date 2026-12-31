# Wave 11A — Autonomous Commercial Growth & Quota Integrity

**Stand:** 2026-12-31 00:50Z · **Productie:** `338da2b1e896542b135966a40512c36a182072e9` (PR #584 squash, live `2026-12-31T00:49:44.487Z`; CI run `52872259424` 10/10 groen) · **Productie (nul- en eindmeting):** `9.068` uniek koopbaar (49,07%), NL 7.796, DE 5.956, beide 4.684, 24.903 ACTIVE; 0 verlies · **Status:** quotumintegriteit structureel aangescherpt, autonome groei ingericht voor het eerstvolgende venster (`2026-12-31T08:00:00Z`); **50%-mijlpaal niet bereikt in dit venster** omdat het gedeelde eBay `buy.browse`-quotum bij aanvang al `5.000/5.000` verbruikt was; **0 live calls** uitgevoerd · **Docs-PR:** op branch `wave11a-report` · **Geen Codex Review.**

## 1. Samenvatting

- **Uitgangspositie en doel:** 9.068 unieke koopbare onderdelen (49,07%), 24.903 ACTIVE-aanbiedingen, gat tot 50% = 172 (drempel 9.240). Productie is in deze sessie niet gewijzigd: **9.068 uniek / 24.903 ACTIVE / 49,07%**, 0 verlies.
- **Harde quotumblokkade in dit venster:** officiële telemetrie (00:28:14Z) `buy.browse`: limit 5.000, count 5.000, remaining 0, blocked true, reset `2026-12-31T08:00:00Z`. `buy.browse.item.bulk` heeft 5.000 remaining maar levert geen titel/aspects/MPN en is niet bruikbaar voor acquisitie. De preflight van de nieuwe Wave 11A-batch stopte fail-closed met `QUOTA_RECONCILIATION_MISMATCH_UNACCOUNTED_USAGE` en `call_budget: 0`; **0 Browse-calls**.
- **Onverklaard verbruik:** het exacte verbruik van 30-12 08:00–09:13Z blijft **niet bewezen toe te wijzen**. Alle GitHub-workflows zijn uitgesloten als oorzaak (geen run in dat interval; de dagrun van 09:12:57Z zag al 5.000/0 en deed 0 calls). Render's publieke status toont geen actieve eBay-taak (dispatcher uit, 0 dispatches, alleen Amazon-scheduler); Render-logs/services zijn met de bestaande toegang niet te inspecteren (`Unauthorized`). Bewezen is wél een structureel lek: de quota-guard was opt-in, zodat handmatige/ lokale of externe scripts met dezelfde credentials buiten de ledger konden verbruiken.
- **Structurele fix:** `EbayBrowseApiClient` activeert de duurzame `EbayCallBudgetGuard` nu **standaard fail-closed** voor echte live credentials op de officiële endpoints (geen opt-in env meer nodig), met stabiele handmatige batch-id (`manual-<agent|shared>`) en dagrun-fallback `daily-local-shared`. Alleen test-doubles, overschreven endpoints en `NODE_ENV=test` blijven geïsoleerd; expliciete `EBAY_CALL_BUDGET_GUARD=on` forceert de guard altijd. Externe processen die niet onze code gebruiken kunnen alleen door credentialrotatie/scoped keys volledig worden gestopt; dat is niet zonder eigenaarstoestemming gedaan.
- **Autonome acquisitie ingericht:** priorityplan `output/wave11a/ebay/acquisition_plan.json` met 7.451 eligible onderdelen: **296 GSC-top-500 zero-buy eerst** (0 had ooit de bewezen DE `de1`-query), daarna **4.598 verse fitment-first** en **2.614 oudere non-de1 checkpoints**. De dagrun laadt dit plan en forceert de 296 GSC-onderdelen naar de kop van `NO_BUY_LINK` met `de1` als eerste query (cooldown/oude historie overschreven); daarna de fitment-first-volgorde. De nieuwe gescheduleerde workflow `wave11a-autonomous-growth.yml` draait na de dagrun in hetzelfde venster (max 1.400 calls, cumulatief over herstarts), publiceert add-only via de bestaande releaseketen en voorkomt dubbele `de1`-queries via de huidige-vensterhistorie.
- **Rendementsmeting:** aparte velden voor nieuwe unieke koopbare onderdelen, GSC-prioriteitseerste kooplinks, eerste NL/DE-koopmogelijkheden, calls per nieuw uniek, resultaat per strategie en werkelijk resterend quotum zijn aanwezig in dagrun en runner. In dit venster: **0 calls, 0 nieuwe unieke, 0 eerste GSC/NL/DE-links; calls per nieuw uniek n.v.t.**; bewezen benchmark `de1` = 5,99 calls per nieuw uniek.
- **50%-mijlpaal:** niet bereikt in dit venster (geen nepregistratie). Zodra productie ≥ 9.240 uniek bereikt, wordt de mijlpaal geregistreerd en loopt de bestaande autonome groei door richting **10.000 uniek (54,11%; vanaf 9.068 nog 932)**.
- **Release:** PR #584 (head `902dec23671b18391c29838012b8988fd717d788`, CI run `52872259424` **10/10 groen**, squash `338da2b1e896542b135966a40512c36a182072e9`, productie live `2026-12-31T00:49:44.487Z`; `/api/version` commit `338da2b1`, production, database connected/persistent schema 4). Productievalidatie: 9.068 uniek, NL 7.796, DE 5.956, beide 4.684, alleen-NL 3.112, alleen-DE 1.272, zero-buy 9.412, 24.903 ACTIVE (eBay 16.523, Amazon 8.380 = overlay 4.934 + registry 3.579), coverage 49,07%, gat 50% 172, baseline-verlies 0, QA `49505100301`/`11484007100` niet koopbaar, dispatcher disabled (0 dispatches). Workflow `wave11a-autonomous-growth.yml` staat actief geregistreerd (id `475066588`) met crons 09:20/11:20/13:20/15:20Z.

## 2. Onverklaard eBay-quotumverbruik — bewijs vs vermoeden

### 2.1 Bewezen feiten

| Bron | Bewijs |
|---|---|
| Officiële eBay-telemetrie (00:28:14Z) | `buy.browse` limit 5.000 / count 5.000 / remaining 0 / blocked true / reset `2026-12-31T08:00:00Z`; `buy.browse.item.bulk` 5.000 remaining (ongebruikt, geen titel/aspects/MPN). |
| GitHub-runs 30-12 (alle 27 gecontroleerd) | Geen workflow die eBay-calls kan doen tussen einde `Affiliate growth 109G` (06:09:47Z) en watchdog (09:12:25Z). Dagrun `dual-market-expansion` run `52718823431` (09:12:57–09:32:23Z) zag quota 5.000/0 en deed **0 calls**; uitkomst `COMMERCIAL_RUN_COMPLETED_NO_NEW_OFFERS`. |
| Latere GitHub-runs 30-12 | Scheduled dual-market runs 16:25/18:42/20:53Z stopten in 30–60s door de bestaande daily guard (alle stappen geskipped). `Affiliate growth 109G` 14:10Z/23:33Z sloeg de live-batch stap over (`vars.AFFILIATE_GROWTH_RUNNER != github`). `de-evidence-refresh` 11:59:13–12:00:21Z (cron 04:20Z liep 7,5 uur laat) kreeg `NO_BUDGET`, `quota_remaining: 0`, `api_calls: 0`; oude PR #265 (`bd18c88b`) is niet gemerged en verklaart niets vóór 09:13Z. `wave7`/`wave8j` hadden geen run. |
| Render publieke status | `/api/database-monitor/coverage.json`: `commercial_engines.dispatcher.enabled=false (DISPATCHER_DISABLED)`, 0 dispatches, laatste dagrun 09:13Z. `/intern/affiliate-status`: 404 `NO_STATUS_YET` (geen phase109g-run op Render). `/intern/amazon-continuous`: alleen Amazon-scheduler, 0 nieuwe ACTIVE vandaag. `server.js` bevat geen eBay Browse-call; de dispatcher gebruikt alleen GitHub API en staat uit. |
| Quotumguard vóór Wave 11A | `EbayBrowseApiClient.resolveBudgetGuard()` was opt-in (`EBAY_CALL_BUDGET_GUARD=on` of expliciete guard). Tientallen scripts/clients (o.a. `de4c_refresh_de_evidence.mjs`, `phase109_ebay_expansion.mjs`, `wave8h_evidence_recovery.mjs`, phase131/121/125/132/123/129/130, `EbayAffiliateProvider`, `BulkMatchingEngine`, `SharedKnowledgeBank`) maakten clients zonder guard en konden dus met dezelfde credentials buiten de ledger verbruiken. |
| Historisch bewezen parallellek | Wave 10Y run 2 (1.373 calls) en run 2b (1.154 calls) liepen gelijktijdig: 860 dubbele onderdelen; 2.160 + 2.846 = 5.006 verklaarde de 5.000/0 van dat venster. |

### 2.2 Wat niet bewezen is (vermoeden)

- **Welke consumer** de 5.000 calls tussen 30-12 08:00Z en 09:13Z heeft gedaan is **niet aantoonbaar**. GitHub-workflows zijn uitgesloten; Render's publieke status wijst niet op een eBay-taak, maar Render-logs/workers/cron konden niet worden geïnspecteerd (integratie `RENDER_LIST_SERVICES` gaf `Unauthorized`; geen Render API-key aanwezig). Een oud Render-proces, lokale handmatige run of andere agent/chat met dezelfde `EBAY_CLIENT_ID` is mogelijk, maar niet bewezen. De officiële teller is eenduidig 5.000/0; daarom is het venster als uitgeput behandeld en zijn geen calls gedaan.
- **Credentials zijn niet gewijzigd of geroteerd**; dat vereist expliciete toestemming van de eigenaar. Alleen de eigenaar kan met credentialrotatie/scoped keys externe processen die onze code niet gebruiken volledig uitsluiten.

### 2.3 Structurele maatregelen Wave 11A

1. **Guard default-on/fail-closed** in `EbayBrowseApiClient`: echte `EBAY_CLIENT_ID` + `EBAY_CLIENT_SECRET` op de officiële endpoints en geen testomgeving → lazy guard automatisch actief. Handmatige/andere repo-processen krijgen een stabiele batch-id `manual-${EBAY_CALL_AGENT || 'shared'}`; een herstart in hetzelfde venster kan de 1.400-limiet niet resetten. Reconciliatie met de officiële quota blokkeert bij elke afwijking > 3 calls; onbekend/onvoldoende resterend quotum betekent 0 calls.
2. **Dagrun zonder GitHub-run-id**: valt terug op stabiele `daily-local-shared` in plaats van `BATCH_ID_REQUIRED`; testruns gebruiken een geïsoleerd ledger in hun outputmap en kunnen de echte ledger niet vervuilen.
3. **Coördinatie vóór ledger-mutatie**: de Wave 11A-runner controleert eerst of de dagrun in hetzelfde venster is afgerond. Is dat niet zo, dan wordt de ledger niet aangeraakt en stopt de run met `SUPPLEMENTARY_BATCH_COORDINATION_BLOCKED` (0 calls). Gescheduleerde runs behandelen een guard/coördinatieblokkade als schone no-op (`--treat-blocked-as-noop`, exit 0) zodat herhaalcron geen valse storingen geeft.
4. **Gedeelde concurrency + stabiele batch**: alle eBay-workflows blijven in `affiliate-ebay-quota-shared`; de nieuwe workflow zet `EBAY_CALL_BUDGET_GUARD=on` maar géén run-id batch; de runner leidt `wave11a-<quota-reset>` af per venster.
5. **Grenzen ongewijzigd**: 5.000 calls/venster, 400 reserve, 1.400 per autonome batch cumulatief over herstarts, geen tweede commerciële batch als de dagrun het venster al heeft verbruikt (of niet succesvol is afgerond).

## 3. Autonome acquisitie — ontwerp en bewijs

### 3.1 Priorityplan (offline, 0 calls)

`node scripts/wave10z_ebay_acquisition.mjs --out-dir=output/wave11a/ebay --batch-prefix=wave11a --plan-only` →

| Tier | Aantal | Invulling |
|---|---|---|
| `gsc_zero_buy` | **296** | GSC-top-500 zero-buy; 0 had een bewezen `de1`-checkpoint; alle 296 staan vooraan in `ordered_parts` en in `gsc_zero_buy_parts`. |
| `fresh_fitment` | **4.598** | Verse fitment-first zero-buy (geen checkpoint, geen recente search/cooldown, geen `de1` in huidig venster). |
| `unproven_de1_fitment` | **2.614** | Oudere non-de1 checkpoints fitment-first gerangschikt. |
| **Totaal eligible** | **7.451** | Productiesnapshot 31-12 00:23Z: 9.068 buyable / 9.412 zero-buy. |

### 3.2 Dagrun

- `scripts/dual_market_affiliate_expansion.mjs` leest `output/wave11a/ebay/acquisition_plan.json` (niet in `NODE_ENV=test`) en geeft `priorityOrder`, `forceIncludeParts` en `forceDe1Parts` door aan `buildCommercialSearchQueues`.
- De 296 GSC-onderdelen worden in `NO_BUY_LINK` **geforceerd** opgenomen (ook bij 3-dagencooldown of oude niet-DE-queryhistorie) en in planvolgorde vóór alle andere onderdelen gezet. `force_de1_primary: true` zorgt dat `runNoBuyLinkPhase` de bewezen `de1`-query (`EEEE NNN NNNN`, `EBAY_DE`, `deliveryCountry:DE`) als eerste en enige eerste query gebruikt, ook als `history` oude queries bevat. Daarna volgen de verse fitment-first-kandidaten en de overige zero-buy.
- `historyHasDe1Attempt` in `CommercialSearchQueues` voorkomt dat een onderdeel dat in hetzelfde venster al de exacte DE `de1`-query kreeg (bijv. door de dagrun) die query nogmaals betaalt.

### 3.3 Wave 11A-runner en autonome workflow

- `scripts/wave10z_ebay_acquisition.mjs` (hardened Wave 10Z-runner) is herbruikt met `--out-dir=output/wave11a/ebay --batch-prefix=wave11a`: uitbreidingen zijn (a) volledige `ordered_parts`/`gsc_zero_buy_parts`/`tier_by_part` in het plan, (b) uitsluiting van `de1`-historie uit het **huidige** venster (zodat de runner na de dagrun geen dagrun-`de1`-onderdelen herhaalt), (c) coördinatie vóór ledger-mutatie, (d) `--treat-blocked-as-noop`.
- `.github/workflows/wave11a-autonomous-growth.yml`: schema `09:20Z`, `11:20Z`, `13:20Z`, `15:20Z` dagelijks (catch-up als GitHub crons vertraagt), `workflow_dispatch` met max 1.400, concurrency `affiliate-ebay-quota-shared`, `EBAY_CALL_BUDGET_GUARD=on`, geen `EBAY_CALL_BATCH_ID`, GitHub App-preflight vóór elke API-call, `npm ci`, add-only import via `scripts/wave11a_import_ebay.mjs`, quality gate, PR met verliesvrije rebase, CI en `wave8n_automerge_helper.mjs` (squash + productievalidatie). Checkpoints, state, ledger en rapporten worden in de PR gecommit, zodat een volgend venster of herstart niet opnieuw betaalt.
- **Volgorde in het venster:** dagrun 31-12 (cron 08:30Z + watchdog) verbruikt eerst de GSC-296 en fitment-first via `NO_BUY_LINK`; daarna draait de Wave 11A-batch in hetzelfde venster uitsluitend als de dagrun succesvol is afgerond, binnen maximaal 1.400 calls en de 4.600 vensterruimte (400 reserve blijft staan). Bij 5,99 calls per nieuw uniek is voor 172 onderdelen richting 50% ongeveer 1.030 calls nodig.
- **Geen dubbele batches/offline herhaling:** bestaande checkpoints worden hergebruikt en overgeslagen; het plan sluit recente search/cooldown en `de1`-historie uit; de bestaande offline herassessment is niet opnieuw uitgevoerd (geen nieuwe offline scan).

### 3.4 Bewijs preflight (0 calls)

`node scripts/wave10z_ebay_acquisition.mjs --out-dir=output/wave11a/ebay --batch-prefix=wave11a --preflight-only --treat-blocked-as-noop` (00:28:14Z):

- quota: limit 5.000 / count 5.000 / remaining 0 / blocked true / reset `2026-12-31T08:00:00Z`;
- batch-id `wave11a-2026-12-31T08:00:00.000Z`; coördinatie `DAILY_RUN_COMPLETED_IN_WINDOW` (dagrun 30-12);
- guard `QUOTA_RECONCILIATION_MISMATCH_UNACCOUNTED_USAGE` (officieel 5000 vs ledger 0), `blocked: true`, `call_budget: 0`; **0 Browse-calls**.

## 4. Commerciële rendementsmeting

| Meting | Wave 11A nu (dit venster) | Waar gemeten / benchmark |
|---|---|---|
| Nieuwe unieke koopbare onderdelen | **0** (geen calls; productie blijft 9.068) | dagrun `DUAL_MARKET_REPORT.json` + runner `acquisition_summary.json` |
| GSC-prioriteitsonderdelen met eerste kooplink | **0** (0 calls) | `execution.gsc_priority_yield` (dagrun) en `gsc_priority_yield` (runner): zonder kooplink voor/na, onderzocht, nieuwe GSC-onderdelen, calls per nieuw GSC-onderdeel |
| Eerste NL-koopmogelijkheden | **0** | dagrun `first_nl_buyable_parts_added`, runner `first_nl_links` |
| Eerste DE-koopmogelijkheden | **0** | dagrun `first_de_buyable_parts_added`, runner `first_de_links` |
| Calls per nieuw uniek onderdeel | **n.v.t. (0 calls / 0 nieuw)** | bewezen `de1`-benchmark 5,99 calls per nieuw uniek (fitment-first) |
| Resultaat per zoekstrategie | **0 calls** | dagrun `commercial_query_strategy_outcomes`; runner `arms.de1` |
| Werkelijk resterend quotum | **0** (`buy.browse`, reset 31-12 08:00Z); bulk 5.000 ongebruikt | officiële `/rate_limit`-probe in preflight/quota_before_live/quota_after_live |

**Mijlpaal:** 50% = 9.240 uniek is in dit venster niet bereikt (9.068; 49,07%; gat 172). Er is geen mijlpaalregistratie gefabriceerd. De volgende mijlpaal is 10.000 uniek (54,11%; vanaf 9.068 nog 932). Zodra productie ≥ 9.240 bereikt, wordt de 50%-mijlpaal geregistreerd en zet de bestaande autonome keten de groei voort.

## 5. Amazon en nieuwe partners

Ongewijzigd gelaten: bestaande Amazon-matchingregels en lokale leveringsregels blijven leidend; Agent 1 blijft eigenaar van Amazon-activatie. De 4 zero-buy NEEDS_EVIDENCE-onderdelen (`41281400601`, `11480201205`, `11330201200`, `00883421006`) zijn niet algemeen herbeoordeeld (0 READY, 0 activaties); QA-correctie `49505100301` (2 rijen, 12 totaal) blijft behouden. Creators API, STIHL Affiliate en ManoMano DE blijven gated tot de eigenaar geautoriseerde toegang heeft verkregen; bestaande voorbereide integraties zijn hergebruikt zonder nieuwe activatie of fictieve links.

## 6. Checks en release

- Gerichte tests: `tests/wave11a_autonomous_growth.test.js` **7/7**, `tests/wave10z_quota_security.test.js` **11/11**, `tests/wave10y_road_to_50.test.js` **4/4**, `tests/wave10j_queues_simulated.test.js` **2/2** (volledige gesimuleerde dagrun met alle vijf queues), `npm run test:gate` **7/7**.
- Offline checks: `node --check` op alle gewijzigde scripts, `git diff --check`; importer `--dry-run` → 0 offers geselecteerd (geen writes); dagrun dry-run met priorityplan → `NO_BUY_LINK` 9.412, eerste prioriteitsonderdelen gemarkeerd met `force_de1_primary` en planvolgorde.
- Release: PR #584, head `902dec23671b18391c29838012b8988fd717d788`, CI run `52872259424` **10/10 groen** (`quality-gate`, 6× `node-contract-shard`, `node-contract-tests`, `browser-e2e`, `trust-audit`), squash `338da2b1e896542b135966a40512c36a182072e9`, Render-deploy live `2026-12-31T00:49:44.487Z`; productievalidatie 00:49–00:50Z: 9.068 uniek / 24.903 ACTIVE / NL 7.796 / DE 5.956 / beide 4.684 / 0 verlies / QA niet koopbaar / dispatcher disabled. Workflow actief (id `475066588`). Geen Codex Review.

## 7. Bewijsbestanden

- `output/wave11a/ebay/acquisition_plan.json`, `preflight.json`, `quota_before_live.json`, `import_selection.json`
- `output/wave11a/prod/production_summary.json`, `version_after.json`, `buyable_after.json`, `coverage_after.json`
- `data/affiliate/ebay_call_budget_ledger.json` (venster `2026-12-31T08:00Z`, geblokkeerd wegens mismatch; 0 calls)
- `src/affiliate/EbayBrowseApiClient.js`, `src/affiliate/CommercialSearchQueues.js`
- `scripts/dual_market_affiliate_expansion.mjs`, `scripts/wave10z_ebay_acquisition.mjs`, `scripts/wave11a_import_ebay.mjs`
- `.github/workflows/wave11a-autonomous-growth.yml`
- `tests/wave11a_autonomous_growth.test.js`, `tests/run_current_production_tests.js`
- `docs/AGENT_COORDINATION.md`, `docs/RELEASE_MERGE_PROTOCOL.md`
