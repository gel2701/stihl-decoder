# Wave 10A — Autonomous Commercial Growth & Activation Report

**Datum:** 2026-12-14  
**Uitgangscommit (`main`):** `8e99064` (Wave 9F + Amazon Phase 113D)

---

## 1. Uitgangssituatie & Live Baseline (14 december 2026, vóór Wave 10A)

| Meetpunt | Waarde (live baseline) | Opmerking |
| --- | --- | --- |
| Canonieke onderdelen | 18.480 | Ongewijzigd behouden |
| Model-onderdeelkoppelingen | 181.394 | Ongewijzigd behouden |
| Indexeerbare modellen NL / DE | 504 / 504 (van 507) | Ongewijzigd behouden |
| Live eBay ACTIVE-aanbiedingen | 13.567 (`EBAY_NL`: 8.914, `EBAY_DE`: 4.653) | 6.057 unieke eBay-onderdelen |
| Live Amazon ACTIVE-aanbiedingen (`verified_amazon_registry`) | 3.446 (`amazon.nl`: 1.617, `amazon.de`: 1.829) | +15 runtime overlay in Fase 113D (`3.461` werkelijk getoond op productpagina's, ontbrak nog in `coverage.json`) |
| Unieke koopbare onderdelen NL / DE | 7.544 NL / 3.671 DE | Bron: Wave 10A uitgangsstand |
| Amazon-kandidaten werkvoorraad | 2.000 (`maxCandidates` hard-cap in `AmazonContinuousSources.js`) | Ontgrendeld naar `9.023` unieke archiefkandidaten (88 `READY_FOR_ACTIVATION`) |

---

## 2. P0 — Herstel autonome eBay-dagrun (`dual-market-expansion.yml`)

### Vastgestelde oorzaak van het uitblijven van 14 december 08:30 UTC
1. De workflow `.github/workflows/dual-market-expansion.yml` stond uitsluitend gepland op één tijdstip (`cron: '30 8 * * *'`) zonder vangnet bij GitHub Actions-cronvertraging of uitval.
2. Uit GitHub Actions-runlogs van 13–14 december blijkt dat GitHub's hosted `schedule`-wachtrij structureel 3 tot 15 uur vertraging had of crons oversloeg (`de-evidence-refresh.yml` 04:20Z startte op 13 dec pas om 19:15Z; op 14 dec had géén enkele `schedule`-workflow vóór 12:05 UTC gestart, en `dual-market-expansion.yml` had tot dat moment alleen `workflow_dispatch`-runs gedraaid).

### Gerealiseerde verbetering
- **Idempotente missed-run recovery guard** (`evaluateDailyRunGuard()` in `src/affiliate/WorkflowCoordinator.js` + `scripts/check_daily_ebay_run_guard.mjs`):
  - Extra off-peak fallback-crons toegevoegd (`42 11 * * *` en `47 14 * * *` UTC) buiten de drukke `:00/:15/:30`-vensters.
  - Vóór elke zware setup of eBay Browse API-call controleert de guard of in het huidige eBay-quotumvenster (vanaf `08:00:00Z`) al een `completed` + `success` run op `main` heeft gedraaid. Zo ja, dan sluit de fallback-cron binnen enkele seconden af (`DAILY_RUN_ALREADY_COMPLETED_IN_QUOTA_WINDOW`, 0 API-calls, geen dubbele PR). Zo nee, dan start automatisch exact één herstelrun (`MISSED_OR_PENDING_DAILY_RUN`).
  - `workflow_dispatch` bevat voortaan ook `force_run` voor handmatige runs.

### Gecontroleerde inhaalrun van 14 december (`49282221888`)
- Gestart op `main` om `12:05:54Z` na verificatie dat geen eerdere eBay-run liep en de `400`-call veiligheidsreserve beschikbaar was:
  - **Budget**: `ALLOCATED` (`total_budget: 1400`, `safety_reserve: 400`, `remaining_before: 5000`).
  - **Live Browse API-calls**: `654` (`search: 534`, `getItem: 120`, `oauth: 2`, `rateLimit: 2`; `remaining_after: 4370 / 5000`).
  - **Nieuwe directe commerciële groei**:
    - Repo eBay `ACTIVE`: **`10.982 → 11.066`** (`+84` nieuwe ACTIVE-aanbiedingen, `449` opgeslagen/verrijkt).
    - **Eerste Duitse koopmogelijkheden (DE)**: **`+84`** unieke onderdelen (`NL confirmed: 10.455 → 10.458`, `DE confirmed: 4.263 → 4.347`).
    - **Eerste Nederlandse koopmogelijkheden (NL)**: **`+3`** unieke onderdelen (`0,133` nieuwe koopbare onderdelen per API-call).
  - **Autonome keten**: Automatische PR **#382** (`feat(dual-market): NL + DE international delivery expansion (#11)`) aangemaakt met `AUTONOMOUS_APP_ID`; na éénmalige herstart van een transient `phase109a` geheugenspike slaagden alle CI-jobs (`49284021858`: `quality-gate`, `trust-audit`, `browser-e2e`, alle 6 `node-contract-shard` jobs) en is **PR #382 gemerged naar `main`**.

---

## 3. Amazon Phase 113D & Eenmalige Productieconfiguratie op Render

### Actuele stand van Fase 113D
- Fase 113D (`PR #378`, `PR #380`, `PR #381`) is vóór Wave 10A al op `main` en productie beland: de **15 Amazon.nl-kandidaten** uit `amazon_owner_release_113d.json` zijn live geactiveerd naar `/var/data/affiliate/amazon_active_overlay.json` en zichtbaar op alle 15 productpagina's. Ook de `totals.cycles`-teller is in Fase 113D hersteld via `recordCycleCompletion()`.
- **Vastgesteld & opgelost in Wave 10A**: `src/databaseMonitor.js` (`resolveRuntimeActiveAmazonOffers`, `collectDatabaseMonitorStats`, `collectBuyablePartsSnapshot`) negeerde `/var/data/affiliate/amazon_active_overlay.json`, waardoor `coverage.json` en `buyable-parts.json` nog `3.446` i.p.v. het werkelijke live aantal (`3.461`+) rapporteerden. Dat is hersteld: overlay-aanbiedingen worden nu automatisch meegeteld en invalideren direct de monitor-cache bij nieuwe activaties.

### Exacte eenmalige Render Environment-configuratie voor autonome continue activatie
Stel op Render (Service Environment Variables) de volgende waarden in (zonder secrets in code op te slaan):

```text
AMAZON_CONTINUOUS_ENABLED=true
AMAZON_CONTINUOUS_ACTIVATION_ENABLED=true
AMAZON_DIRECT_ASIN_ENABLED=true
AMAZON_CONTINUOUS_INTERVAL_SECONDS=300
AMAZON_CONTINUOUS_BATCH_SIZE=5
AMAZON_ASSOCIATE_TAG_NL=srihldecoder2-21
AMAZON_ASSOCIATE_TAG_DE=srihldecode00-21
```

**Vereiste voorwaarden & autorisaties:**
- `RENDER_DISK_PATH=/var/data` (reeds actief — vereist voor persistente `amazon_continuous_queue.json`, `amazon_continuous_status.json` en `amazon_active_overlay.json`).
- `AMAZON_ASSOCIATE_TAG_NL` en `AMAZON_ASSOCIATE_TAG_DE` voor geldige affiliate-tagging per marketplace (geen globale Creators API-blokkade voor kandidaten die via geautoriseerde lokale bronnen + onafhankelijke catalogusbewijzen en Two-Gate slagen).
- `ADMIN_AUDIT_KEY` (alleen voor beschermde `/intern/*` en `/admin/revenue-import/` beheerdersacties).
- `AMAZON_CONTINUOUS_KILL_SWITCH` blijft uit (`false`/niet gezet); bij nood direct op `true` te zetten zonder redeploy-codewijziging.

---

## 4. Amazon Dual Market: Oplossing `SHIPS_TO_NL_NOT_RECORDED` op Amazon.de

### Root cause
1. `deliveryFromCheck('amazon.de', check)` (`src/affiliate/AmazonContinuousSources.js`) controleerde alleen één gezamenlijke regex (`deutschland|de|lieferung|bezorging`) en markeerde niet afzonderlijk of het bewijs zag op levering naar Nederland (`ships_to_nl`) of levering naar Duitsland (`ships_to_de`).
2. `buildContinuousOffer()` (`src/affiliate/AmazonContinuousEngine.js`) zette voor `amazon.de` altijd `shipping_to_nl_status: 'SHIPPING_UNKNOWN'` en liet `ships_to_de`, `shipping_evidence_de`, `last_shipping_verified_de`, `shipping_evidence_url` en `ships_to_nl` weg.
3. `scripts/phase113b_activation_inventory.mjs` blokkeerde daardoor `11236403200 | B0CGF1XXF1` en `11334001350 | B08F7JDL36` (die beide expliciet `"Bezorgen in Nederland"` + `cannotShipNl: false` bevatten!) ten onrechte met `SHIPS_TO_NL_NOT_RECORDED`, én had een DE-only aanbieding met `ships_to_de: true` geblokkeerd voor Duitse bezoekers.

### Oplossing (zonder versoepeling van verzendbewijs)
- **Strikte scheiding in `deliveryFromCheck('amazon.de')`, `buildContinuousOffer()` en `evaluateAmazonCandidate()`**:
  - `amazon.de` met bevestigd **Duits leverbewijs** (`ships_to_de: true` + verse `shipping_evidence_de` ≤ 30 dagen) activeert zelfstandig voor **Duitse bezoekers** (`DE`), met `shipping_to_nl_status: 'SHIPPING_UNKNOWN'` zodat deze **nooit** op Nederlandse pagina's verschijnt.
  - `amazon.de` met bevestigd **Nederlands leverbewijs** (`cannotShipNl: false` + `"Bezorgen in Nederland"`/`ships_to_nl: true` + product-URL + controledatum) vult volledig `shipping_to_nl_status: 'SHIPS_TO_NL_CONFIRMED'`, `shipping_evidence_url` en `shipping_checked_at`, maar claimt **geen** `ships_to_de` zonder afzonderlijk Duits leverbewijs.
  - `amazon.nl` blijft strikt vereisen dat levering naar Nederland bevestigd is (`cannotShipNl !== true` en `delivery_status === 'SHIPS'`).
- **Resultaat op `scripts/phase113b_activation_inventory.mjs`**: Alle **17 van 17** READY-kandidaten (16 unieke onderdelen, inclusief beide `amazon.de`-kandidaten `11236403200 | B0CGF1XXF1` en `11334001350 | B08F7JDL36`) zijn nu `fully_activatable: 17`, `blocked: 0`.

---

## 5. Amazon Continuous Worker Opschaling & Permanente Verrijking

- **Doorvoer & veiligheidsgrenzen (`AmazonContinuousEngine.js` + `AmazonContinuousQueue.js` + `server.js`)**:
  - Standaard scheduler-frequentie verhoogd van `900s` (1 kandidaat/15 min = max 96/dag) naar `300s` met begrensde batchgrootte **`5` kandidaten per cyclus** (instelbaar via `AMAZON_CONTINUOUS_INTERVAL_SECONDS` en `AMAZON_CONTINUOUS_BATCH_SIZE`, max 25), begrensd door `DEFAULT_DAILY_LIMIT = 400` en automatische noodrem bij 3 opeenvolgende `SOURCE_UNAVAILABLE`-fouten.
  - `totals.cycles` blijft exact 1 per uitgevoerde cyclus en overleeft herstarts.
  - Live `buyableParts`-snapshot wordt in `server.js` direct meegetoond en gebruikt voor prioriteit aan de selector.
- **Prioriteitsvolgorde (`asPriorityBasis`)**:
  1. Onderdelen **zonder** enige bestaande directe kooplink (`+2000`).
  2. Statusvolgorde strikt hersteld: `READY_FOR_ACTIVATION` (`+1000`) > `TECHNICAL_MATCH_ACCEPTED` (`+500`) > `DISCOVERED` (`+250`) > `NEEDS_EVIDENCE` (`+0`).
  3. GSC-prioriteitsmodellen (`+150`), onafhankelijk catalogusbewijs (`+60`), leverings-/merkdekking en eigenaar-SiteStripe-prioriteit.
- **Anti-churn bij ongewijzigd bewijs**:
  - Statische `NEEDS_EVIDENCE`-kandidaten (`BRAND_NOT_VERIFIABLE`, `MISSING_BRAND`, `AMBIGUOUS_MULTIPLE_PART_NUMBERS`, `AMBIGUOUS_KIT_OR_ASSEMBLY`, `INDEPENDENT_ASIN_CORROBORATION_MISSING`) krijgen `awaiting_new_evidence: true` en `last_evaluated_fingerprint`, en worden **niet** telkens opnieuw geëvalueerd totdat een verrijking de `evidence_fingerprint` daadwerkelijk verandert.
- **Volledige archiefvoorraad ontsloten**:
  - `readEvidenceArchiveSource()` verhoogd van harde `2.000`-limiet naar `10.000` (ontsluit alle **`9.023`** unieke archiefkandidaten en **`88` `READY_FOR_ACTIVATION`-kandidaten** verspreid over `amazon.nl` en `amazon.de`).

---

## 6. Dagelijkse Commerciële Monitoring (`/database-monitor/` & `/api/database-monitor/coverage.json`)

- Uitgebreid met **`collectCommercialHealthSnapshot()`** in `src/databaseMonitor.js` en gerenderd op `/database-monitor/`:
  - **Live runtime-overlay meegerekend** in alle Amazon- en totaalcijfers (zowel NL als DE-only unie zonder dubbeltelling).
  - **eBay dagelijkse status**: laatste gemeten run, API-budgetstatus, resterend eBay-quotum, nieuwe eerste NL/DE-kooplinks, en nieuwe ACTIVE-aanbiedingen vandaag en afgelopen 7 dagen.
  - **Amazon Continuous Worker status**: scheduler/activatiestatus, laatste cyclus, aantal cycli, verwerkt vandaag t.o.v. daglimiet, laatste batchgrootte, voorraad `READY_FOR_ACTIVATION` vs `NEEDS_EVIDENCE` vs `awaiting_new_evidence`, top blokkaderedenen in de werkvoorraad, en nieuw geactiveerde aanbiedingen.
  - **Stilstand- en foutmeldingen (`alerts`)**: automatische waarschuwingen bij verlopen eBay-dagrun (`>28u`) of stilgevallen Amazon worker (`>60m`) of uitgeschakelde activatie bij `READY_FOR_ACTIVATION > 0`.
  - **Voortgang commerciële mijlpalen**: directe vergelijking met `8.000 → 10.000` NL, `4.000 → 5.000` DE, `15.000` eBay ACTIVE en `3.500 → 4.000` Amazon ACTIVE.
  - **Privacy & omzetintegriteit**: nul PII, uitgaande klikken blijven strikt gescheiden van verkopen en ontbrekende commissiegegevens worden als `Onbekend` getoond (nooit `€0`).

---

## 7. Validatie & Contracttests (lokaal)

- `npm run test:gate`: **7/7 PASS**
- `node --test tests/phase113_amazon_continuous_engine.test.js tests/wave10a_autonomous_commercial_growth.test.js`: **31/31 PASS**
- `node --test tests/de2_de_activation.test.js tests/dual_market_expansion.test.js tests/phase104b_gsc_activation.test.js tests/wave8n_autonomous_growth.test.js tests/wave7_revenue_seo_localization.test.js`: **100% PASS**
- `node --test tests/wave9a_growth_conversion_revenue.test.js tests/wave9b_visibility_revenue.test.js`: **6/6 PASS**
- `node scripts/phase113b_activation_inventory.mjs --json`: **17/17 activatable (`blocked: 0`)**
- Volledige CI (alle 6 `node-contract-shard` jobs, `trust-audit`, `browser-e2e`) en live productierooktest draaien via de Wave 10A PR op GitHub Actions en Render.
