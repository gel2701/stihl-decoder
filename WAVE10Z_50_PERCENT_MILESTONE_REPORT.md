# Wave 10Z — 50% Milestone & Commercial Priority

**Stand:** 2026-12-30 23:35Z · **Productie:** `865d064b5b847ad6ff44b94c1d07035ba9c8c2f9` (PR #582, squash, live 23:34:04Z; CI 10/10 groen) · **Productie (nul- en eindmeting):** `9.068` uniek koopbaar (49,07%), ongewijzigd · **Status:** quotumbeveiliging hersteld en getest; 50%-mijlpaal **niet bereikt in dit venster** doordat het gedeelde eBay `buy.browse`-quotum bij aanvang al 5.000/5.000 verbruikt was (reset `2026-12-31T08:00:00Z`) · **Docs/report-PR:** op branch `wave10z-report` · **Geen Codex Review.**

## 1. Samenvatting

- **Doel:** minimaal **9.240** unieke koopbare onderdelen (50% van 18.480). Uitgangspunt productie 30-12 22:46Z: **9.068** uniek (49,07%), NL 7.796, DE 5.956, beide 4.684, alleen-NL 3.112, alleen-DE 1.272, zero-buy 9.412, ACTIVE 24.903. **Gat tot 50%: 172.**
- **Resultaat:** **9.068** uniek koopbaar gebleven; **0 nieuwe onderdelen geactiveerd**; gat tot 50% blijft **172**. Dit is geen uitvoeringsfout maar een harde externe quotumblokkade: bij preflight (23:17:12Z) meldde eBay `buy.browse` **count 5.000 / limit 5.000 / remaining 0 / blocked true**, reset **2026-12-31T08:00:00Z**. Het `buy.browse.item.bulk`-quotum (5.000 remaining) is niet bruikbaar voor identiteitsherstel (geen titel/aspects/MPN).
- **Quotumbeveiliging hersteld:** nieuwe centrale, duurzame `EbayCallBudgetGuard` (ledger per venster en batch, cumulatief over herstarts, reservering vóór iedere HTTP-call inclusief retries, 1.400 per batch, 5.000−400 per venster, officiële quotumreconciliatie met conservatieve stop, 429-blokkade). Geïntegreerd in `EbayBrowseApiClient`, de dagrun, de Wave 10Z-runner en alle eBay-workflows (gedeelde concurrency-group + guard-env). **11/11 gerichte tests groen.**
- **Wave 10Y-quotumdaling verklaard:** de 1.116 "niet-toegeschreven" calls waren **run 2 die parallel aan run 2b doorliep** (860 dubbele onderdelen); 2.160 + 2.846 eigen calls = 5.006 verklaart 5.000/0. Oorzaak: twee onafhankelijke processen zonder duurzame gedeelde teller/lock.
- **Dagrun 30-12 en huidig venster:** dagrun om 09:13Z zag het quotum al op 5.000/5.000 en deed 0 calls (`COMMERCIAL_RUN_COMPLETED_NO_NEW_OFFERS`, run `52718823431`). Tussen 06:09:46Z en 09:12:57Z liep geen repo-workflow; Wave 10Y eindigde 04:22:50Z vóór de reset van 08:00Z. Vermoeden: externe consumer met dezelfde `EBAY_CLIENT_ID` of telleranomalie; niet aantoonbaar welke.
- **Acquisitie klaar voor het volgende venster:** Wave 10Z-plan prioriteert de **296 GSC-top-500 zero-buy-onderdelen** (0 daarvan had al een bewezen `de1`-checkpoint), daarna 4.598 verse fitment-first zero-buy en 2.614 oudere non-de1 checkpoints (totaal 7.451 eligible). Geen live calls uitgevoerd; preflight blokkeerde correct met `QUOTA_RECONCILIATION_MISMATCH_UNACCOUNTED_USAGE` (officieel 5.000 vs ledger 0) en `call_budget: 0`.
- **Offline herstel:** 4.807 zero-buy checkpoints + registry cross-eval + offerstore → **0 herstelbare aanbiedingen**.
- **Amazon:** de 4 resterende zero-buy NEEDS_EVIDENCE-onderdelen (`41281400601`, `11480201205`, `11330201200`, `00883421006`) opnieuw beoordeeld uit bestaande bronnen: 17 kandidaten, **0 READY**. QA-correctie `49505100301` (2 rijen) en 12 schorsingen totaal behouden; geen activatie (Agent 1 blijft eigenaar).
- **GSC-rendementsmeting:** aparte cohortmeting toegevoegd aan de dagrun (`execution.gsc_priority_yield`) en aan de Wave 10Z-runner (`gsc_priority_yield`), naast de algemene onderdelendekking.
- **Volgende mijlpaal:** na 50% wordt de doelstelling **10.000 unieke koopbare onderdelen (54,11%)**; vanaf 9.068 is dat nog **932** onderdelen.

## 2. Quotumonderzoek Wave 10Y — bewezen oorzaken vs vermoedens

### 2.1 Bewezen (eigen logs en tellers)

| Bewijs | Waarde |
|---|---|
| Vensterstart | `2026-12-30T08:00:00Z`; startcount 03:51Z: **2.160** (remaining 2.840) |
| Run 1 (`live_run1.log`) | 183 onderdelen, **319 calls** |
| Run 2 (`live_run2.log`) | 1.075 onderdelen, **1.373 calls**; eindigde 04:22:30Z met count **4.970**, remaining **30**, `stop_reason: null` |
| Run 2b (`live_run2b.log`) | 881 onderdelen, **1.154 calls**; 04:07:51–04:22:50Z; eindigde count **5.000**, remaining **0** |
| Overlap run 2 ∩ run 2b | **860 onderdelen** (dubbele queries) |
| Unie verwerkte onderdelen | 1.279 (run 2 uniek niet in 2b: 215; 2b niet in run 2: 21) |
| Eigen calls totaal | 319 + 1.373 + 1.154 = **2.846** |
| Controle | 2.160 + 2.846 = **5.006** → verklaart 5.000/0 vrijwel volledig |

**Bewezen oorzaak:** run 2 en run 2b waren twee onafhankelijk gestarte processen die gelijktijdig liepen (run 2b startte 04:07:51Z terwijl run 2 nog liep). Er was geen duurzame gedeelde budgetregistratie of lock; de runner-teller stelde het budget per invocation in en niet cumulatief over herstarts. Daardoor werd het batchmaximum van 1.400 overschreden (2.846 calls in de golf) en werden 860 onderdelen dubbel bevraagd. De eerder gerapporteerde "1.116 niet-toegeschreven calls" zijn deze parallelle run 2; er is voor Wave 10Y geen externe consumptie aantoonbaar.

### 2.2 Dagrun 30-12 en het huidige venster

- **Bewezen:** dagrun 30-12 startte 09:13Z in venster `2026-12-30T08:00Z` met officieel count **5.000 / remaining 0**; record `COMMERCIAL_RUN_COMPLETED_NO_NEW_OFFERS`, run `52718823431`, 0 calls, 0 ACTIVE (PR #580/#581). Tussen het einde van Affiliate growth 109G (run `52692241079`, 06:09:46Z) en watchdog/dagrun (09:12:57Z) liep geen repository-workflow die eBay-calls kon doen. Wave 10Y eindigde om 04:22:50Z, ruim vóór de reset van 08:00Z, en kan de consumptie van 08:00–09:13Z dus niet verklaren.
- **Vermoeden (niet aantoonbaar):** een externe consumer van dezelfde `EBAY_CLIENT_ID` (andere agent, chat of tool buiten deze repository) heeft het venster na 08:00Z gevuld, of er is sprake van een telleranomalie. De officiële `count 5.000 / remaining 0` is echter eenduidig; daarom wordt het venster als uitgeput behandeld.
- **Huidig venster (23:17:12Z):** officieel `count 5.000 / limit 5.000 / remaining 0 / blocked true`, reset `2026-12-31T08:00:00Z`. Het `buy.browse.item.bulk`-quotum staat op 5.000 remaining, maar levert alleen shipping/prijs/GTIN/affiliate-URL en geen titel/aspects/MPN; het is daarom niet ingezet.

## 3. Herstel van de quotumbeveiliging

### 3.1 Nieuwe centrale guard

`src/affiliate/EbayCallBudgetGuard.js` (schema `wave10z-ebay-call-budget-ledger-v1`) met duurzame ledger `data/affiliate/ebay_call_budget_ledger.json`:

- **Durabele cumulatieve registratie per batch en venster:** ledger sleutelt op eBay-reset (`window_reset_utc`/`window_start_utc`) en op `batch_id`; tellers worden **vóór** iedere Browse-call atomair weggeschreven (lockbestand + tmp/rename). Een herstart met hetzelfde `batch_id` (Wave 10Z: `wave10z-<reset>`) kan het verbruikte batchbudget niet resetten.
- **Centrale pre-call controle, inclusief retries:** `EbayBrowseApiClient` roept vóór elke `search`, `getItem` en `getItems`-fetch `beforeBrowseCall()` aan; iedere retry is een nieuwe HTTP-call en dus een nieuwe reservering. Bij weigering verlaat geen HTTP-verzoek het proces (`quota_guard_blocked`, `quota_guard_reason`).
- **Grenzen:** max **1.400** Browse-calls per batch (search + getItem + getItems samen; een caller kan de grens niet verhogen), max **5.000 − 400 reserve = 4.600** per venster per resource, en officieel `remaining − 1 ≥ 400`. Onbekend quotum is nooit toestemming.
- **Reconciliatie met officieel quotum:** de guard vergelijkt officiële `count`/`remaining` met de eigen ledger per resource (tolerantie 3 calls voor propagatievertraging). Elke grotere afwijking in beide richtingen blokkeert venster en batch conservatief (`QUOTA_RECONCILIATION_MISMATCH_UNACCOUNTED_USAGE` of `..._LOCAL_EXCEEDS_OFFICIAL`). Een HTTP 429 of een rate-limit-header onder de reserve blokkeert het venster eveneens (`RATE_LIMITED_429`/`RESERVE_PROTECTED`).
- **Coördinatie tussen agents/workflows:** alle vijf eBay-workflows gebruiken de bestaande gedeelde concurrency-group `affiliate-ebay-quota-shared` en kregen `EBAY_CALL_BUDGET_GUARD=on`, een stabiele `EBAY_CALL_BATCH_ID` en `EBAY_CALL_AGENT`; de ledger wordt in de `git add` van elke workflow meegenomen. De Wave 10Z-runner weigert een live batch wanneer de dagrun in hetzelfde venster niet succesvol is afgerond (`evaluateSupplementaryBatchCoordination`), zodat geen extra batch de dagrun-guard omzeilt.
- **Betaalde resultaten behouden:** Wave 10Z schrijft checkpoints en state atomair (tmp + rename), hergebruikt bestaande checkpoints na een crash zonder opnieuw te betalen en bewaart de guard-ledger met alle gereserveerde calls.

### 3.2 Integratie

- `src/affiliate/EbayBrowseApiClient.js`: opt-in guard via `options.budgetGuard` of `EBAY_CALL_BUDGET_GUARD=on` (lazy, met gratis `/rate_limit`-probe als `quotaProvider`); bestaande tests en non-live paden ongewijzigd.
- `scripts/dual_market_affiliate_expansion.mjs`: dagrun maakt de guard vóór de eerste Browse-call, verlaagt `effective_budget` tot de guardruimte en rapporteert `execution.budget_guard` + `quota_accounting.budget_guard_*`.
- `scripts/wave10z_ebay_acquisition.mjs`: nieuwe bewaakte runner met `--plan-only` en `--preflight-only` (0 Browse-calls); live modus is vergrendeld zolang de guard of coördinatie blokkeert.
- `.github/workflows/{dual-market-expansion,affiliate-growth-109g,de-evidence-refresh,wave7-ebay-expansion,wave8j-cloud-knowledge-activation}.yml`: guard-env en ledger in commits.

### 3.3 Bewijs van werking op het huidige venster

`node scripts/wave10z_ebay_acquisition.mjs --preflight-only` (23:17Z, alleen gratis `/rate_limit`-probe, 0 Browse-calls):

- coördinatie: `allowed: true` (`DAILY_RUN_COMPLETED_IN_WINDOW`, dagrun `52718823431`);
- guard: `allowed: false`, `QUOTA_RECONCILIATION_MISMATCH_UNACCOUNTED_USAGE`, `official_used: 5000`, `local_ledger_used: 0`, `difference: 5000`;
- `call_budget: 0`, `blocked_reason: QUOTA_GUARD_BLOCKED:QUOTA_RECONCILIATION_MISMATCH_UNACCOUNTED_USAGE`;
- ledger: venster `2026-12-31T08:00:00Z` vastgelegd als geblokkeerd, 0 calls gereserveerd.

### 3.4 Tests

`tests/wave10z_quota_security.test.js` **11/11 groen** (opgenomen in `tests/run_current_production_tests.js`): constanten 5.000/400/1.400; cumulatief batchbudget over herstart met hetzelfde batch-id; gedeelde venstertelling over batches; vensterreserve over batches; officiële remaining-reserve; onbekend/onvolledig quotum weigert; reconciliatiemismatch in beide richtingen blokkeert; quota-probe en retries tellen; client blokkeert vóór `fetch` bij batchcap; 429 blokkeert verdere calls; supplementaire batch vereist afgeronde dagrun. Daarnaast groen: `tests/wave10k_quota_guard.test.js`, `tests/wave10y_road_to_50.test.js`, `npm run test:gate` (7/7), `node --check` en `git diff --check`.

## 4. 50%-acquisitie — plan, uitvoering en blokkade

- **Stand productie:** 9.068 / 9.240 = **49,07%**; nog **172** onderdelen tot 50%; zero-buy 9.412.
- **Offline herstel uitgeput:** `scripts/wave10z_offline_reassess.mjs` beoordeelde 4.807 zero-buy checkpoints (734 review-kandidaten, 2.680 rejected) met de huidige matcher en evidence registry → **0 herstelbare offers**; extra registry cross-eval (803 target-overlaps) → 0 ACCEPT; `ebay_offers.json` bevat 0 zero-buy offers. Review-redenen: 637 `UNKNOWN` (`TITLE_ONLY_NEEDS_EVIDENCE`), 49 `DE_AFFILIATE_URL_UNAVAILABLE`, 19 `BUNDLE_OR_KIT`, 29 `CONFLICTING_MPN,CONTRADICTORY_MATCH`.
- **Wave 10Z-plan (`output/wave10z/ebay/acquisition_plan.json`):**
  - Tier 1 **GSC-top-500 zero-buy**: **296** onderdelen; **0** daarvan had ooit een `de1`-checkpoint (2.394 eerdere `de1`-checkpoints betreffen andere onderdelen). Alle 296 staan dus vooraan, ongeacht oudere checkpoints.
  - Tier 2 **verse zero-buy fitment-first**: **4.598** (4.807 checkpoints en 290 recente zoekgeschiedenis uitgesloten).
  - Tier 3 **oudere zero-buy zonder `de1`-checkpoint, fitment-first**: **2.614**.
  - Totaal eligible: **7.451**; rangschikking fitmentbreedte → GSC-rang → onderhoud/reparatie → supersessie → Duitse naam.
- **Runner:** `scripts/wave10z_ebay_acquisition.mjs` gebruikt uitsluitend de bewezen `de1`-strategie (één exacte geformatteerde DE-query op `EBAY_DE:DE`), 5,99 calls per nieuw uniek onderdeel in de fitment-first-meting. Elke call is bewaakt; checkpoints worden direct atomair weggeschreven.
- **Geen live calls in dit venster:** het quotum was bij aanvang 0 remaining en de guard blokkeert reconciliatiemismatch; er zijn **0 Browse-calls** gedaan (alleen de gratis read-only quotumprobe). De 50%-mijlpaal is daardoor niet gehaald. Bij 5,99 calls per nieuw uniek zijn voor 172 onderdelen ongeveer **1.030 calls** nodig, ruim binnen één 1.400-batch en de 4.600-call vensterruimte.

## 5. Amazon — vier resterende zero-buy-onderdelen

Bron: `output/wave10x/amazon/needs_evidence_items.json`, `data/affiliate/verified_amazon_registry.json`, product-check-archief, search-hit-archief, QA-schorsingsbestand. Evaluatie via de bestaande `evaluateAmazonCandidate()`; **geen beleidswijziging, geen live Amazon-calls, geen Creators API-calls, geen activatie**.

| Onderdeel | Catalogusnaam | Kandidaten | Uitkomst | Toelichting |
|---|---|---:|---|---|
| `41281400601` | Stihl Muffler | 1 | NEEDS_EVIDENCE | 4-pack "4 STUKS … 4128-140-0601" tegen `package_quantity: 1` (PACKAGE_QUANTITY_MISMATCH); catalogus "Stihl Muffler"; geen geldige alternatieve ASIN |
| `11480201205` | Stihl 11480201205 Cylinder with piston Ø 39 mm | 1 | NEEDS_EVIDENCE | titel "Passend for STIHL MS182 MS182C Zylinderkolbenringstift-Kit 39 mm" zonder onderdeelnummer, generieke tekst; geen alternatief |
| `11330201200` | Stihl Cylinder And Piston 44Mm | 14 | NEEDS_EVIDENCE | titel noemt `1133 020 1200` én `1133 020 1201` (ambigu; `11330201201` niet in catalogus, geen bewezen supersessie); registry `B0FHH2DQKB`/`B0BL2N6L3G` staan op `INCORRECT_MATCH_CONFIRMED` (46 mm Big Bore vs catalogus 44 mm); alle 14 archiefkandidaten NEEDS_EVIDENCE |
| `00883421006` | Stihl Function Ergo Trousers (Waist 38"–42") | 1 | NEEDS_EVIDENCE | "Stihl Werkbroek Function Ergo (nieuw model 2019)", geen onderdeelnummer in titel; geen alternatief |

- **Totaal:** 4 zero-buy-doelen, **17 kandidaten geëvalueerd**, **0 READY**, **0 nieuwe aanbiedingen**. Rapport `output/wave10z/amazon/four_parts.json`.
- **QA en behoud:** `data/affiliate/amazon_qa_suspended_offers.json` bevat nog steeds 12 schorsingen, waaronder 2 rijen voor `49505100301`; `49505100301` en `11484007100` zijn in productie niet koopbaar. Bestaande matching- en lokale leveringsregels zijn niet gewijzigd.
- **Creators API:** bestaande adapter behouden; Duitse definitieve accountgoedkeuring wordt aangevraagd, API-toegang is nog niet beschikbaar; **0 onbevoegde calls, 0 fictieve credentials**.
- **Agent 1** blijft eigenaar van Amazon-activatie.

## 6. Nieuwe affiliatepartners

- `SupplierFeedAdapter` voor **STIHL officieel affiliateprogramma** en **ManoMano Duitsland** blijft gereed; status ongewijzigd `NEEDS_AUTHORIZATION` / `PENDING_OWNER_PROGRAM_DATA`; geen geautoriseerde programmagegevens, **0 activaties, 0 fictieve links**, geen nieuwe infrastructuur gebouwd.

## 7. Meting en acceptatie

| Gevraagde meting | Resultaat |
|---|---|
| Unieke koopbare onderdelen | **9.068 → 9.068** (0); coverage **49,07%**; zero-buy 9.412 |
| ACTIVE-aanbiedingen per leverancier | **ongewijzigd 24.903**: eBay 16.523, Amazon 8.380 (overlay 4.934 + registry 3.579) |
| Eerste NL- en DE-koopmogelijkheden | **0 nieuw** (geen activatie); bestaand NL 7.796, DE 5.956, beide 4.684 (alleen-NL 3.112, alleen-DE 1.272) |
| GSC-top-500 zonder kooplink | **296** (204 met kooplink), ongewijzigd; aparte rendementsmeting toegevoegd |
| Calls per nieuw uniek onderdeel | **n.v.t. in Wave 10Z (0 calls / 0 nieuw)**; bewezen `de1`-benchmark 5,99 calls per nieuw uniek (fitment-first) |
| Werkelijk resterend quotum | **`buy.browse`: 0 remaining (5.000/5.000), reset `2026-12-31T08:00:00Z`**; `buy.browse.item.bulk`: 5.000 remaining (niet bruikbaar voor identiteit) |
| Behoud bestaande koopbare onderdelen | **0 verlies** (`baseline_lost: []`); `49505100301` en `11484007100` niet koopbaar; 12 QA-schorsingsrijen behouden |
| Afstand tot 50% | **172** onderdelen (9.240 − 9.068) |
| Afstand tot volgende mijlpaal 10.000 (54,11%) | **932** onderdelen (10.000 − 9.068) |
| Amazon vier zero-buy-onderdelen | 17 kandidaten → **0 READY**; 0 activaties |
| Offline herstel | **0** nieuwe aanbiedingen (4.807 checkpoints + registry/offerstore) |
| Nieuwe actieve batch / dagrun-omzeiling | **geen**: 0 Browse-calls; preflight geblokkeerd door guard; dagrun 30-12 ongewijzigd (0 calls, run `52718823431`) |

**Productievalidatie na deploy (23:34:08Z):** `/api/version` commit `865d064b5b847ad6ff44b94c1d07035ba9c8c2f9`, environment `production`, database connected/persistent, `analytics_schema_ready: true`, schema 4, `deployed_at: 2026-12-30T23:34:04.097Z`; homepage HTTP 200; `buyable-parts.json` 9.068 uniek / 24.903 ACTIVE (eBay 16.523, Amazon 8.380, overlay 4.934, registry 3.579), NL 7.796, DE 5.956, beide 4.684; `baseline_lost: []`; `49505100301` en `11484007100` niet koopbaar; GSC-top-500 zonder kooplink 296 (204 met kooplink). Vóór deploy (23:19:53Z) was dezelfde stand gemeten op commit `7c974b40`.

**Checks en release:** `tests/wave10z_quota_security.test.js` 11/11, `tests/wave10k_quota_guard.test.js` groen, `tests/wave10y_road_to_50.test.js` groen, `npm run test:gate` 7/7 groen, `node --check` en `git diff --check` schoon. PR #582: head `91656a2d59f4ddeb5c571c6570c58ee1e2066741`, CI run `52861523236` **10/10 groen** (`quality-gate`, 6× `node-contract-shard`, `node-contract-tests`, `trust-audit`, `browser-e2e`), squash-merge `865d064b5b847ad6ff44b94c1d07035ba9c8c2f9`, Render-deploy live `2026-12-30T23:34:04.097Z`, productiegegevens opgehaald 23:34:08Z. Geen Codex Review aangevraagd.

## 8. Volgende stappen en mijlpaal 10.000

1. **Mijlpaal 50% (9.240):** open bij de reset `2026-12-31T08:00:00Z`. De dagrun van 31-12 (cron `30 8 * * *`, watchdog) draait eerst met `de1` op de `NO_BUY_LINK`-reeks (GSC-prioriteit voorop). Daarna kan de bewaakte Wave 10Z-runner in hetzelfde venster een batch van maximaal 1.400 calls draaien, uitsluitend nadat de dagrun succesvol is afgerond en binnen de 4.600-call vensterruimte (400 reserve blijft staan). Bij 5,99 calls per nieuw uniek is voor 172 onderdelen ongeveer 1.030 calls nodig.
2. **Volgende commerciële mijlpaal:** na het bereiken van 50% is de doelstelling **10.000 unieke koopbare onderdelen (54,11% van de huidige catalogus 18.480)**. De autonome dagelijkse acquisitie blijft doorgaan; geen nieuwe infrastructuur nodig.
3. **GSC-rendementsmeting:** de dagrun rapporteert vanaf nu `execution.gsc_priority_yield` (cohort top-500: zonder kooplink voor/na, onderzochte GSC-onderdelen, toegerekende calls per queue-fase, nieuwe GSC-onderdelen, calls per nieuw GSC-onderdeel en nieuwe GSC-onderdelen per call; seller-sweeps zijn niet per onderdeel toegerekend). De Wave 10Z-runner rapporteert hetzelfde cohort over alle persistente Wave 10Z-verwerkingen.
4. **Monitoren:** de eerste taak in het nieuwe venster is `node scripts/wave10z_ebay_acquisition.mjs --preflight-only`. Bij een nieuwe reconciliatiemismatch (externe consumptie) stopt de guard opnieuw conservatief en wordt geen batch gestart zonder oorzaakonderzoek.

## 9. Bewijsbestanden

- `output/wave10z/prod/buyable_before.json`, `version_before.json`, `buyable_after.json`, `version_after.json`, `wave10z_production_summary.json`
- `output/wave10z/ebay/offline_reassessment.json`, `checkpoint_inventory.json`, `offline_registry_overlap.json`, `registry_cross_eval.json`
- `output/wave10z/ebay/acquisition_plan.json`, `preflight.json`, `quota_before_live.json` (lokale logbestanden `plan_only.log`/`preflight_only.log` zijn niet gecommit)
- `data/affiliate/ebay_call_budget_ledger.json`
- `output/wave10z/amazon/four_parts.json`
- `src/affiliate/EbayCallBudgetGuard.js`, `src/affiliate/EbayBrowseApiClient.js`, `scripts/dual_market_affiliate_expansion.mjs`, `scripts/wave10z_ebay_acquisition.mjs`, `scripts/wave10z_offline_reassess.mjs`, `scripts/wave10z_amazon_four_parts.mjs`
- `tests/wave10z_quota_security.test.js`, `tests/run_current_production_tests.js`
- `.github/workflows/{dual-market-expansion,affiliate-growth-109g,de-evidence-refresh,wave7-ebay-expansion,wave8j-cloud-knowledge-activation}.yml`
- `docs/AGENT_COORDINATION.md`, `docs/RELEASE_MERGE_PROTOCOL.md`
