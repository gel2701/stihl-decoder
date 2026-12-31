# Wave 11B — Quota Accountability & Road to 10.000

**Stand:** 2026-12-31 02:45Z · **Productie:** `c4081bfeeb7f03556167ca82cd3f4f019f1a4d44` (PR #588 squash, live `2026-12-31T02:34:57.970Z`) · **Productie (meting 02:35Z, geen verouderde nulmeting):** `9.068` uniek koopbaar (49,07%), NL 7.796, DE 5.956, beide 4.684, 24.903 ACTIVE; 0 verlies · **Status:** cross-runtime centrale quotumadministratie en locking ingericht en getest; GSC-deduplicatie gecorrigeerd; **50%-mijlpaal (9.240) niet bereikt in dit venster** omdat het gedeelde eBay `buy.browse`-quotum bij aanvang al `5.000/5.000` verbruikt was; **0 live calls** uitgevoerd · **Docs-PR:** op branch `wave11b-docs` · **Geen Codex Review aangevraagd.** (De Codex-bot plaatste uit eigen beweging twee opmerkingen bij PR #588; de twee genoemde fouten zijn inhoudelijk opgelost en getest.)

## 1. Samenvatting

- **Commerciële stand:** productie is niet gegroeid in dit venster: **9.068 uniek / 24.903 ACTIVE / 49,07%**, 0 verlies. Gap tot 9.240 = **172**; gap tot 10.000 = **932**. De autonome keten stopt niet bij 50%: de bestaande dagrun en `wave11a-autonomous-growth.yml` lopen door in het venster vanaf 08:00Z en zijn nu centraal begrensd op 5.000/venster, 400 reserve, max 1.400 per batch cumulatief over herstarts.
- **Harde quotumblokkade:** officiële telemetrie `02:00:19Z`: `buy.browse` count 5.000 / limit 5.000 / remaining 0 / blocked true / reset `2026-12-31T08:00:00Z`; `buy.browse.item.bulk` 5.000 remaining (ongebruikt, geen titel/aspects/MPN). Live acquisitie is vóór 08:00Z niet mogelijk; **0 Browse-calls**.
- **Centrale quotumadministratie (nieuw):** `src/affiliate/CentralQuotaLedger.js` bewaart één JSON-ledger op de aparte branch `quota-state` via de GitHub Contents API met SHA compare-and-swap. Alle echte Browse-calls van onze code gebruiken nu deze centrale ledger naast de lokale ledger: één exclusieve lease per quotumvenster, gedeelde venster- en batchboekhouding, cumulatieve 1.400-limiet over herstarts, periodieke voortgangsrapportage (elke 10 calls), officiële reconciliatie met conservatieve stop, en fail-closed bij ontbrekende token/configuratie/API/state.
- **Alle runtimes:** `EbayBrowseApiClient` vereist de centrale ledger voor echte live credentials op officiële endpoints; dagrun (`dual_market_affiliate_expansion.mjs`), Wave 10Z/11A-runner (`wave10z_ebay_acquisition.mjs`) en de overige live scripts (`phase109_ebay_expansion.mjs`, `de4c_refresh_de_evidence.mjs`, `wave8h_evidence_recovery.mjs`) geven de lease netjes vrij bij een schone afsluiting. Alle zes eBay-workflows geven `github.token` mee aan de centrale ledger, hebben stabiele batch-id's per venster (`daily`, `growth109g`, `de-evidence-refresh`, `wave7`, `wave8j`; Wave 11A houdt `wave11a-<reset>`) en delen de concurrency-group `affiliate-ebay-quota-shared`.
- **GSC-deduplicatie:** 296 + 4.598 + 2.614 = **7.508** is de som van de pools vóór deduplicatie. **57** GSC-onderdelen zaten ook in de oudere non-de1-pool; de eerste tier wint (GSC > fresh > unproven). Uniek eligible = **7.451** = 296 GSC + 4.598 fresh + 2.557 unproven. Het plan en de rapportage tonen nu beide cijfers expliciet (`pre_dedup_total`, `duplicate_assignments_removed`, `tiers`, `tier_pool_sizes`, `tier_overlaps`); de 296 GSC-onderdelen staan onveranderd vooraan met `de1` als eerste route.
- **Dagruns en onverwerkte resultaten:** sinds de vorige release (`2026-12-31T00:49Z`) hebben **geen eBay-workflows** gedraaid; `wave11a-autonomous-growth.yml` heeft **0 runs** (eerste cron 09:20Z). Laatste dagrun-watchdog `52857039601`, laatste `affiliate-growth-109g` `52862808321`; run `52718823431` leverde 0 live calls en 0 geselecteerde aanbiedingen; `live_checkpoints` is leeg. Er waren geen onverwerkte resultaten die zonder API-calls geïmporteerd konden worden.
- **Amazon:** Compatibility First en Activation First ongewijzigd; alleen bestaande voorbereide integraties gecontroleerd. Creators API: mode `DISABLED`, credential_status `MISSING` (geen env/secret); SupplierFeedAdapter: alle programma's `authorized: false` (`stihl_de_awin_20646` = `FEED_AVAILABLE`, overige `NEEDS_AUTHORIZATION`/`NEEDS_EVIDENCE`/`PROGRAM_ENDED`/`UNSUITABLE`), dus voorbereid op geautoriseerde feedverwerking zonder fictieve links of activatie. Agent 1 blijft eigenaar van Amazon-activatie.
- **Release:** PR #588 (head `6e98bef2a4561ac8f9af15c87fb03191226fa4e0`, CI run `52886380516` **10/10 groen**, squash `c4081bfeeb7f03556167ca82cd3f4f019f1a4d44`), productie live `2026-12-31T02:34:57.970Z`; `/api/version` commit `c4081bfe`, production, database connected/persistent schema 4.

## 2. Productie en dagruns

### 2.1 Actuele productiestand (meting 02:35Z, productiecommit `c4081bfe`)

| Meting | Waarde |
|---|---|
| Unieke koopbare onderdelen | **9.068** (49,07% van 18.480; gap 50% = 172; gap 10.000 = 932) |
| NL / DE / beide | NL 7.796 · DE 5.956 · beide 4.684 · alleen-NL 3.112 · alleen-DE 1.272 |
| ACTIVE-aanbiedingen | **24.903** (eBay 16.523; Amazon 8.380) |
| eBay detail | store active 16.523 / 7.804 onderdelen; published direct 13.907 / 6.410; `EBAY_NL` 9.258, `EBAY_DE` 4.649 |
| Amazon detail | 8.380 ACTIVE / 2.321 onderdelen (NL 3.882 / DE 4.498); overlay 4.934 + registry 3.579; 12 overlay-afwijzingen |
| Coverage | `store/published/country_union` = 9.068/9.068/9.068, discrepantie 0; GSC-prioriteit 20/20 modellen met pagina/onderdelen/koopoptie |
| Baseline-verlies | **0**; QA `49505100301` en `11484007100` niet koopbaar |
| Dispatcher | `enabled: false` (`DISPATCHER_DISABLED`), 0 dispatches; laatste dagrun-uitkomst `COMMERCIAL_RUN_COMPLETED_NO_NEW_OFFERS` (0 calls) |
| Zichtbare kooplinks | MS 170-onderdelenpagina (`/kettingzagen/ms-170/onderdelen/`): 550 eBay-links, 400 Amazon-links; affiliate `campid=5339245312` aanwezig |

### 2.2 Dagruns en eigen runs sinds de vorige release

- GitHub-runs sinds `2026-12-31T00:49Z`: uitsluitend CI-runs (PR's #588, #589, video-commerce-login/titel, docs-PR's) en main-pushes; **geen** `dual-market-expansion`, `wave11a-autonomous-growth`, `affiliate-growth-109g`, `de-evidence-refresh`, `wave7` of `wave8j`-run.
- `wave11a-autonomous-growth.yml`: **0 runs** (eerste cron 09:20Z); dagrun-watchdog laatst `52857039601` (30-12 22:54Z); `affiliate-growth-109g` laatst `52862808321` (30-12 23:33Z).
- Run `52718823431` (dagrun 30-12): 0 live calls, uitkomst `COMMERCIAL_RUN_COMPLETED_NO_NEW_OFFERS` (PR #580/#581); `import_selection.json` 0 offers, `live_checkpoints` leeg → **geen onverwerkte resultaten**.
- Huidig venster (reset 08:00Z): nog geen dagrun of batch gestart; eerstvolgende geplande run is de dagrun-cron 08:30Z, gevolgd door Wave 11A 09:20Z (catch-up 11:20/13:20/15:20Z). Beide gebruiken nu de centrale quotumledger.

## 3. Quotumverbruik — verbruikers en centrale locking

### 3.1 Onderzochte mogelijke verbruikers

| Consument | Bevinding |
|---|---|
| GitHub Actions | Alle eBay-workflows gecontroleerd: sinds 00:49Z geen run; wave11a 0 runs; 30-12 dagrun 0 calls, groei/refresh-runs geskipped of `NO_BUDGET`; geen GitHub-consumer die het venster van 30-12 08:00–09:13Z kan verklaren (zie Wave 11A/10Z-rapporten). Vanaf nu gebruiken alle zes workflows dezelfde centrale ledger + stabiele batch-id per venster. |
| Render-webservice | `server.js` bevat geen eBay Browse-call; publieke coverage toont dispatcher `disabled` en 0 dispatches. |
| Render-workers/cronjobs | Geen Render-API-toegang: de Render-connector gaf eerder `Unauthorized`; services/workers/cronjobs/logs konden niet worden geïnspecteerd. Publieke status toont alleen de Amazon-scheduler. |
| Handmatige scripts | `EbayBrowseApiClient` vereist nu de centrale ledger voor echte live credentials; handmatige runs krijgen een stabiele batch-id `manual-<agent|shared>` en vallen zonder token fail-closed (`CENTRAL_QUOTA_UNCONFIGURED`). |
| Achtergrondprocessen / herstartende batches | Centrale lease + stabiele batch-id: een tweede runtime krijgt `CENTRAL_QUOTA_LEASE_HELD`; een niet-vrijgegeven (gecrashte) batch houdt zijn volledige plafond in het venster en kan in hetzelfde venster niet hervatten (`CENTRAL_BATCH_INTERRUPTED_CONSERVATIVE_STOP`); de cumulatieve 1.400-limiet overleeft een herstart in een nieuwe checkout. |
| Oudere deployments | Een oude Render-deployment met oude code kan niet centraal worden gestopt zolang die code draait; Render-deploygeschiedenis kon niet worden gecontroleerd (`Unauthorized`). |
| Andere agents / externe toepassingen | Buiten onze code niet afdwingbaar zonder credentialrotatie/scoped keys; rotatie is niet gedaan (eigenaarstoestemming vereist). Onverklaard verbruik van 30-12 blijft onbewezen; het venster is als uitgeput behandeld (0 calls). |

### 3.2 Centrale ledger en locking (Wave 11B)

- **Opslag:** `central_ebay_quota_ledger.json` op branch `quota-state` (repo default `gel2701/stihl-decoder`), geschreven via GitHub Contents API met de bestands-SHA als atomische compare-and-swap; de branch en het bestand worden bij eerste gebruik automatisch aangemaakt. Config via `EBAY_QUOTA_CENTRAL_TOKEN`, `EBAY_QUOTA_CENTRAL_REPO`, `EBAY_QUOTA_CENTRAL_BRANCH`, `EBAY_QUOTA_CENTRAL_PATH`; in workflows gevuld met `${{ github.token }}`/`${{ github.repository }}` en `contents: write`.
- **Model:** per venster één lease (`owner_id` = host:pid:batch, `batch_id`, TTL 10 min, verlengd bij voortgang); een batch reserveert vooraf zijn volledige plafond (max 1.400, nooit meer) in het venster; vensterplafond = min(5.000, officieel limiet) − 400 reserve = 4.600; gebruik wordt elke 10 calls en bij reconciliatie/afsluiting gerapporteerd; een schone afsluiting geeft het ongebruikte plafond vrij; een gecrashte batch blijft volledig gereserveerd en is in dat venster geblokkeerd.
- **Volgorde en fail-closed:** de officiële quota-reconciliatie gebeurt vóór elke plafond/reserve-beslissing; onverklaard verbruik boven de tolerantie blokkeert het hele venster centraal (dus voor elke runtime); een centrale storing tijdens een pre-call probe geeft `CENTRAL_QUOTA_UNAVAILABLE` en blokkeert de call (geen terugval op verouderde lokale state); ontbrekende token/configuratie/API/ongeldige state geeft `CENTRAL_QUOTA_*` en 0 calls.
- **Ongewijzigde grenzen:** 5.000 calls per quotumvenster, 400 reserve, max 1.400 per batch cumulatief over herstarts, bestaande dagrun-idempotentie en `affiliate-ebay-quota-shared`. Geen quotumomzeiling, geen dubbele batches, geen credentialrotatie.
- **Grens van de garantie:** de centrale ledger bindt alle runtimes die onze code gebruiken (GitHub Actions, handmatige scripts, toekomstige services). Processen die buiten onze code met dezelfde credentials werken, kunnen alleen door credentialrotatie of scoped keys volledig worden gestopt; dat is een eigenaarsbeslissing.

## 4. GSC-prioriteit en deduplicatie

- **Verklaring 7.508 vs 7.451:** de drie pools bevatten samen 7.508 toewijzingen: 296 GSC-top-500 zero-buy, 4.598 verse fitment-first, 2.614 oudere non-de1-checkpoints. **57** onderdelen staan zowel in de GSC-pool als in de oudere non-de1-pool (0 overlap met de verse pool). De tier-toewijzing is uniek met prioriteit `gsc_zero_buy > fresh_fitment > unproven_de1_fitment`: 296 + 4.598 + 2.557 = **7.451** unieke eligible onderdelen. De GSC-onderdelen staan alle 296 vooraan in `ordered_parts` en in `gsc_zero_buy_parts`.
- **Planbestand:** `output/wave11a/ebay/acquisition_plan.json` opnieuw gegenereerd (plan-only, 0 Browse-calls) met `pre_dedup_total: 7508`, `duplicate_assignments_removed: 57`, `tiers` (gededupliceerd), `tier_pool_sizes` (vóór deduplicatie) en `tier_overlaps`.
- **Eerste zoekroute:** `strategies.de1.targets = ["EBAY_DE:DE"]`; de 296 GSC-onderdelen worden in de dagrun geforceerd naar de kop van `NO_BUY_LINK` met `de1` als eerste query. De bewezen benchmark blijft 5,99 calls per nieuw uniek onderdeel; het GSC-cohort heeft een eigen rendementsmeting in dagrun en runner. In dit venster: **0 calls → 0 nieuwe GSC-links, rendement n.v.t.**

## 5. Commerciële acquisitie

- **Volgorde A–E ongewijzigd:** A GSC-onderdelen zonder kooplink → B overige zonder kooplink → C onderhoud/reparatie → D ontbrekende NL/DE-dekking → E extra aanbiedingen. Bestaande checkpoints, supersessies, fitments en documentatie worden hergebruikt; geen versoepeling van veiligheidsvoorwaarden.
- **Automatische opschaling:** de dagrun (08:30Z) en de gescheduled Wave 11A-batches (09:20/11:20/13:20/15:20Z) lopen in het venster vanaf 08:00Z binnen het werkelijk beschikbare quotum en de centrale vensterruimte. De bestaande meetschakelaars/routegewichten en `--treat-blocked-as-noop` blijven leidend; een geblokkeerde cron is een schone no-op.
- **In dit venster:** 0 live calls, 0 nieuwe unieke koopbare onderdelen, 0 nieuwe ACTIVE-aanbiedingen, 0 eerste NL-kooplinks, 0 eerste DE-kooplinks, 0 nieuwe GSC-dekking, API-calls per nieuw uniek n.v.t., werkelijk resterend quotum **0** (`buy.browse`, reset 08:00Z), onverklaard verbruik in dit venster 0 (geen calls).

## 6. Amazon en leveranciersfeeds

- **Compatibility First / Activation First:** niet aangepast; geen volledige archiefanalyse uitgevoerd; geen nieuwe beoordeling zonder nieuw bewijs of relevante beleidsverbetering; geen fictieve links of ongeautoriseerde acquisitie.
- **Creators API:** `AmazonCreatorsAdapter` mode `DISABLED`, credential_status `MISSING`; `AMAZON_CREATORS_CLIENT_ID`/`SECRET` niet aanwezig; 0 calls.
- **SupplierFeedAdapter:** klaar voor verwerking van een geautoriseerde CSV/XML-feed zodra beschikbaar. Huidige status: `stihl_de_awin_20646` = `FEED_AVAILABLE` (nog niet geautoriseerd), `stihl_official_affiliate_pending`, `simon_profi_technik_awin_113884`, `manomano_de_pending`, `bol_com_site_1573864` = `NEEDS_AUTHORIZATION`; `schweihofer_de_direct`/`stegemann_de_direct` = `NEEDS_EVIDENCE`; `simon_profi_technik_adcell_12457` = `PROGRAM_ENDED`; `stihl_uk_awin_128489` = `UNSUITABLE`; `authorized: false`, 0 activaties.
- **Agent 1:** blijft eigenaar van Amazon-activatie; QA `49505100301` behouden.

## 7. Mijlpalen

- **Eerste mijlpaal 9.240 uniek (50%):** niet bereikt in dit venster: 9.068 uniek (49,07%), gap **172**. Geen mijlpaalregistratie gefabriceerd.
- **Tweede mijlpaal 10.000 uniek (54,11%):** gap **932** vanaf 9.068. De autonome groei stopt niet bij 50%; de centrale begrenzing en de geplande runs blijven actief na het bereiken van 9.240.

## 8. Productievalidatie (02:35Z, commit `c4081bfe`, live `02:34:57Z`)

| Onderdeel | Uitkomst |
|---|---|
| Nieuwe unieke koopbare onderdelen | 0 (ongewijzigd 9.068; 0 live calls) |
| Nieuwe ACTIVE-aanbiedingen | 0 (ongewijzigd 24.903) |
| Eerste NL-kooplinks | 0 |
| Eerste DE-kooplinks | 0 |
| Nieuwe GSC-dekking | 0 (20/20 GSC-prioriteitsmodellen blijven gedekt) |
| API-calls per nieuw uniek onderdeel | n.v.t. (0 calls / 0 nieuw) |
| Werkelijk resterend quotum | 0 (`buy.browse`, reset `2026-12-31T08:00:00Z`); bulk 5.000 ongebruikt |
| Onverklaard quotumverbruik | 0 in dit venster (geen calls); historisch 30-12 onbewezen, venster als uitgeput behandeld |
| Automatische PR/CI/merge/deploy | PR #588: CI run `52886380516` 10/10 groen; squash `c4081bfe`; Render live `02:34:57Z` |
| Zichtbare kooplinks op productie | MS 170-onderdelenpagina: 550 eBay-links + 400 Amazon-links (campid aanwezig) |
| Verlies van bestaande correcte aanbiedingen | 0; QA `49505100301`/`11484007100` niet koopbaar; dispatcher disabled/0 dispatches |
| Codex Review | niet aangevraagd; bot-opmerkingen (centrale outage-deny en lease-behoud bij cap) opgelost en getest |

## 9. Checks en tests

- `tests/wave11b_quota_accountability.test.js`: **10/10** (mock GitHub Contents API met CAS, branch-bootstrap, exclusieve lease over aparte lokale ledgers, cumulatieve batch-limiet over herstart, gecrashte batch conservatief gestopt, vensterblokkade bij onverklaard verbruik voor elke runtime, 400-reserve over runtimes, fail-closed zonder token, centrale outage tijdens pre-call probe blokkeert call, lease-vrijgave bij cap, `finishBudgetLease`, workflow-asserties, plandeaduplicatie).
- `tests/wave11a_autonomous_growth.test.js` **7/7** (bijgewerkt voor 2.557/57/7.508), `tests/wave10z_quota_security.test.js` **11/11**, `tests/wave10y_road_to_50.test.js` **4/4**, `tests/wave10j_queues_simulated.test.js` **2/2** (gesimuleerde dagrun), `tests/de4c_german_durability.test.js` **32/32**, `tests/wave10m_commercial_coverage_acceleration.test.js` **13/13**, `npm run test:gate` **7/7**, `node --check` en `git diff --check` groen.
- CI PR #588: run `52886380516` **10/10 groen** (`quality-gate`, 6× `node-contract-shard`, `node-contract-tests`, `browser-e2e`, `trust-audit`) na eerdere run `52883034421` (2 shards faalden op de mock-client zonder `finishBudgetLease`; opgelost in `de4c_refresh_de_evidence.mjs`).

## 10. Bewijsbestanden

- `src/affiliate/CentralQuotaLedger.js` (nieuw), `src/affiliate/EbayCallBudgetGuard.js`, `src/affiliate/EbayBrowseApiClient.js`
- `scripts/dual_market_affiliate_expansion.mjs`, `scripts/wave10z_ebay_acquisition.mjs`, `scripts/phase109_ebay_expansion.mjs`, `scripts/de4c_refresh_de_evidence.mjs`, `scripts/wave8h_evidence_recovery.mjs`
- `.github/workflows/{dual-market-expansion,affiliate-growth-109g,de-evidence-refresh,wave7-ebay-expansion,wave8j-cloud-knowledge-activation,wave11a-autonomous-growth}.yml`
- `output/wave11a/ebay/acquisition_plan.json` (gededupliceerde tiers + pools + overlaps)
- `tests/wave11b_quota_accountability.test.js`, `tests/wave11a_autonomous_growth.test.js`, `tests/run_current_production_tests.js`
- Productiemeting: `/api/version`, `/api/database-monitor/buyable-parts.json`, `/api/database-monitor/coverage.json` (02:35Z), `/kettingzagen/ms-170/onderdelen/`
- Officiële quota: `02:00:19Z` `buy.browse` 5.000/0 remaining/reset 08:00Z
- `docs/AGENT_COORDINATION.md`, `docs/RELEASE_MERGE_PROTOCOL.md`
