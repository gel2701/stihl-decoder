# Wave 10H — Live Commercial Acceleration

**Datum:** 2026-12-16 (UTC; volgende dagrun 2026-12-17 08:30 UTC)
**Agent:** Agent 2 (Wave 10H)
**Branch:** `freebuff/3bf727302c64121fb383f69f`
**Productie:** <https://www.stihldecoder.nl>

---

## 1. Samenvatting en eerlijke status

Wave 10H zet de commerciële zoekstrategie productieklaar: productiedekking wordt vóór de wachtrijopbouw geladen, onbekend quotum geeft nul budget, de vijf wachtrijen worden opnieuw ingedeeld met NL/DE-afzonderlijke productiedekking, zoekhistorie en gemeten routeopbrengst sturen de verdeling, en Agent 1 krijgt 500 nieuwe Amazon-kandidaten in plaats van opnieuw dezelfde 267 rijen.

**De 17 december-dagrun (venster 08:00 UTC, primaire run vanaf 08:30 UTC) heeft op het moment van dit rapport nog niet plaatsgevonden.** De nieuwste klokmeting was 2026-12-16 22:34 UTC. Daarom bevat dit rapport **geen bewezen live groei**: nieuwe ACTIVE-aanbiedingen, eerste NL/DE-kooplinks, nieuwe unieke koopbare onderdelen en calls per nieuwe koopmogelijkheid zijn voor de 17 december-run nog `pending`. Er is geen extra run geforceerd en geen dubbele commerciële batch gestart.

De GitHub-cron leverde op 2026-12-16 om 22:22 UTC nog een sterk vertraagde geplande run `49919857127` op `main` (`e07ed76`) af. De bestaande idempotente dagrun-guard liet alle live stappen overslaan; de job eindigde groen, er waren 0 API-calls, 0 artefacten en geen PR. Dit bevestigt dat de guard een extra batch in hetzelfde venster tegenhoudt.

---

## 2. Synchronisatie en afstemming

- `main` gelezen en gesynchroniseerd op `e07ed7684619b8bd84ba596d300f566abe1ef786`; de featurebranch is daarop gebaseerd.
- Gelezen: `AGENTS.md`, `docs/AGENT_COORDINATION.md`, `docs/RELEASE_MERGE_PROTOCOL.md`, `WAVE10G_COMMERCIAL_GROWTH_REPORT.md`.
- Wave 10H geregistreerd in `docs/AGENT_COORDINATION.md` (§2, §3, §4, §5, §7, §8, §10, §12), inclusief de wijziging van het gedeelde bestand `src/databaseMonitor.js` (nieuw veld `delivery_markets_by_part`).
- Afstemming Agent 1: de laatste gelezen Agent 1-fase is Fase 119 (#418/#420) met 0 nieuwe ASIN's, 0 nieuwe ACTIVE-aanbiedingen en 0 nieuwe eerste koopmogelijkheden. Er is geen Agent 1-werk overschreven; de Amazon-matchingregels, `TwoGateVerifier`, `VerifiedOfferRegistry`, Route A/B/C, overlay en eigenaarreleases zijn ongewijzigd. Nieuwe kandidaten zijn alleen als data aan Agent 1 geleverd.
- Geen Codex Review gebruikt.

---

## 3. Productiedekking als uitgangspunt

### 3.1 Volgorde hersteld

`scripts/dual_market_affiliate_expansion.mjs` roept nu **eerst** `fetchProductionSnapshot()`, `assessProductionSnapshot()` en `summarizeProductionSnapshot()` aan en bouwt pas daarna de vijf commerciële wachtrijen. De productiesnapshot bevat runtime-aanbiedingen van beide affiliateproviders: Amazon registry plus runtime-overlay en de persistente eBay-store op Render.

### 3.2 NL en DE afzonderlijk

De productiebuyablesnapshot (`/api/database-monitor/buyable-parts.json`, opgebouwd in `src/databaseMonitor.js`) bevat nu naast het bestaande providerveld `marketplace_by_part` het nieuwe veld `delivery_markets_by_part`: per onderdeel de daadwerkelijke levermarkten `['nl']`, `['de']` of `['nl','de']`, inclusief cross-border eBay-verzendbewijs en runtime Amazon-aanbiedingen. `marketplace_by_part` blijft ongewijzigd voor Agent 1.

- `ProductionAdmission.buildProductionSnapshot()` leest dit leveringsveld en valt bij oudere snapshots terug op `marketplace_by_part`.
- `buildCommercialSearchQueues()` gebruikt het leveringsveld (of de fallback) om `NO_BUY_LINK`, `NO_NL_LINK`, `NO_DE_LINK`, `CANDIDATE_MISSING_EVIDENCE` en `EXTRA_OFFER` opnieuw in te delen. Reeds koopbare onderdelen worden naar `EXTRA_OFFER` verplaatst; voor reeds gedekte markten worden geen zoekopdrachten uitgevoerd.
- `classifyProductionClaim()` beoordeelt eerste NL- en DE-claims apart op basis van de leveringsdekking. Bij ontbrekende of onbetrouwbare snapshot (`available !== true`, verlopen, leeg of tegenstrijdig) worden geen eerste-koopclaims bewezen en blijven de bijbehorende tellers `null`.

### 3.3 Gemeten dekking na deployment

Productiebuyablesnapshot na deployment van Wave 10H op 2026-12-16 22:46 UTC (productiecommit `2db8fb5a2353f581477346fb6727567d640b6c9e`, Render-deployment 22:46:20Z): 7.546 unieke koopbare onderdelen, 13.654 eBay- en 3.596 Amazon-aanbiedingen. Het nieuwe veld `delivery_markets_by_part` bevat 7.546 onderdelen met `nl` en 3.755 met `de`, exact gelijk aan `nl_unique_parts_count` en `de_unique_parts_count` (inclusief cross-border). De providerkaart noemt 5.887 `nl`- en 4.658 `de`-onderdelen; juist dat verschil maakte het leveringsveld nodig.

De niet-live wachtrijrun ná deployment (tegen de nieuwe productiesnapshot, `generatedAt` 22:46:44Z, `reliable: true`, `delivery_market_aware: true`) levert:

| Wachtrij | Vóór deployment (fallback providerkaart) | Na deployment (leveringskaart, gemeten) |
|---|---:|---:|
| `NO_BUY_LINK` | 10.934 | 10.934 |
| `NO_NL_LINK` | 626 | 0 (productie-DE-only is 0) |
| `NO_DE_LINK` | 2.671 (217 recent overgeslagen) | 3.534 (257 recent overgeslagen; totaal DE-gat 3.791) |
| `CANDIDATE_MISSING_EVIDENCE` | 1.132 | 1.132 |
| `EXTRA_OFFER` | 4.032 | 3.755 |

De leveringskaart is lokaal gecontroleerd (5.512 NL / 3.755 DE) en in productie bevestigd (7.546 NL / 3.755 DE). De productie-first classificatie gebruikt nu de werkelijke leveringsdekking; `NO_DE_LINK` bevat alleen de 3.534 onderdelen die nog niet recent zijn onderzocht.

---

## 4. Quotumveiligheid en budgetverdeling

### 4.1 Onbekend quotum is geen beschikbaar quotum

`src/affiliate/WorkflowCoordinator.js` geeft bij `null`, `undefined`, `''`, boolean of niet-eindige resterende quota `QUOTA_UNKNOWN` met `total_budget: 0` en `remaining_quota: null`. De oude fallback naar het volledige batchbudget is verwijderd. De limiet van 5.000 calls en de veiligheidsreserve van 400 blijven ongewijzigd; het effectieve batchbudget is begrensd op maximaal 1.400 calls (`MAX_BATCH_BUDGET_CALLS = 1400`).

### 4.2 Werkelijk API-verbruik

De run begrenst besteding op `currentSpend() = max(execution.api_calls, quotaCallsUsed())`, waarbij de quota-telemetrie `search + get_item + get_items` telt. Aanvullende `getItem`-calls worden dus meegerekend en kunnen het budget niet passeren. Het rapport legt `quota_accounting` vast met gebruik, resterend quotum en bron.

### 4.3 Herverdeling naar gemeten opbrengst

De vaste routegewichten zijn vervangen door een gemeten verdeling:

- Basisgewichten (som 1,0): seller sweeps 0,10; directe verificatie 0,05; `NO_BUY_LINK` 0,40; `NO_DE_LINK` 0,25; `NO_NL_LINK` 0,05; `CANDIDATE_MISSING_EVIDENCE` 0,10; `EXTRA_OFFER` 0,05.
- Formule: `smoothed_yield = (nieuwe NL+DE-links + prior_yield * prior_calls) / (calls + prior_calls)`, met `prior_yield = 0,03` en `prior_calls = 200`.
- De routeshare schaalt met `smoothed_yield / prior_yield`; een route die gelijk presteert aan de prior houdt zijn basisaandeel, een beter presterende route groeit en een slechtere krimpt. Een exploratievloer van 0,02 blijft behouden.
- Resultaten worden per route bijgehouden in `coverage.route_performance` en de top-upvolgorde gebruikt de gemeten routegewichten in plaats van vaste percentages.
- De fasevolgorde is `NO_BUY_LINK`, `NO_DE_LINK`, `NO_NL_LINK`, `CANDIDATE_MISSING_EVIDENCE`, `EXTRA_OFFER`.

---

## 5. Prioriteit, zoekhistorie en fairness

- Prioritering in `CommercialSearchQueues.js`: eerste directe kooplink, eerste NL/DE-kooplink, GSC-prioriteitsmodellen (P1 vóór P2/P3), onderhoud/reparatie, daarna extra aanbiedingen; binnen dezelfde rang worden onderdelen met minder pogingen eerder geplaatst.
- Zoekhistorie wordt per wachtrij en onderdeel bewaard in `coverage.search_history[queue][part]`: pogingen, fouten, `last_attempt_at`, `next_eligible_at`, pogingen per markt en activaties.
- Mislukte en succesvolle pogingen worden beide vastgelegd. Binnen de cooldown wordt hetzelfde onderdeel niet opnieuw onderzocht; daarna komt het terug. Lager gerangschikte onderdelen worden niet permanent overgeslagen: de cursor draait door en de geschiedenisrotatie geeft ze een beurt wanneer hoger gerangschikte onderdelen nog in cooldown staan.

---

## 6. Nieuwe Amazon-kandidaten en bewijsverrijking

Uit het archief van 9.023 rijen zijn de 267 rijen van Wave 10G uitgesloten. Daarna zijn 8.644 nieuwe niet-afgewezen rijen gevonden; 112 bewezen foute rijen zijn niet geleverd. De levering aan Agent 1 is begrensd op 500 nieuwe rijen in `output/wave10h/wave10h_candidate_delivery.json` (0 overlap met de oude 267).

| Meetpunt | Waarde |
|---|---:|
| Geleverde nieuwe rijen | 500 |
| `READY_FOR_ACTIVATION` / `NEEDS_EVIDENCE` | 199 / 301 |
| Unieke onderdelen | 294 |
| `amazon.nl` / `amazon.de` | 98 / 402 |
| Rijen met alternatieve ASIN's | 325 |
| Nieuwe supersessieonderdelen / relaties | 58 / 58 |
| Documentaire fitments (onderdelen / rijen) | 29 / 186 |
| Officiële onderdelendocumentatie (onderdelen) | 53 |
| Fitmentonderdelen / fitmentwaarnemingen | 8.422 / 200.663 |
| Zelfde-ASIN bewijs hersteld (rijen) | 5.570 |
| Rijen met onderdeelidentiteitsbewijs | 8.427 van 8.644 nieuwe rijen |
| Rijen met bewijsverrijking (breed) | 8.600 van 8.644 nieuwe rijen |

Bronnen: gecommitte kennisbanksupplement (`data/knowledge_bank_supplemental.json`, 279 documentaire rijen), eerdere geverifieerde kennisbankrun (run `49409200743`: 4.749 records, 151 OEM-nummers, 0 GTIN's), officiële onderdelendocumentatie, fitmentgegevens uit de shards, supersessies en bestaande productwaarnemingen. De live kennisbankmap was in deze sandbox niet gemount (`ACCESS_UNAVAILABLE`, `WINDOWS_PATH_NOT_MOUNTED`); dat is als bronstand vastgelegd.

Beleid ongewijzigd en gerespecteerd: geen Amazon Creators API; Amazon.nl en Amazon.de afzonderlijk gecontroleerd; geen ASIN overgezet tussen marktplaatsen; alternatieve ASIN's behouden; ontbrekende onafhankelijke ASIN-vermelding is geen afkeuringsreden; Compatibility First, Activation First, Route A/B/C en Two-Gate niet gewijzigd; geen activatie, iedere rij houdt `agent1_review_required: true`.

---

## 7. Metingen per dagrun

De nieuwe dagrun rapporteert en meet per run: quotumbenutting, nieuwe ACTIVE-aanbiedingen, eerste NL-kooplinks, eerste DE-kooplinks, nieuwe unieke koopbare onderdelen, extra GSC-modeldekking, API-calls per nieuwe koopmogelijkheid en nieuwe Amazon-kandidaten/bewijsverrijkingen. De productiecontrole op onderdeelpagina's volgt na de deployment en na de dagrun.

| Meetpunt | Waarde 17-12-run (nog pending) |
|---|---:|
| Trigger en run-ID | nog niet uitgevoerd; gepland vanaf 08:30 UTC |
| Gebruikte wachtrijen | vijf dynamische wachtrijen staan klaar |
| Werkelijke API-calls | pending |
| Nieuwe ACTIVE-aanbiedingen | pending |
| Eerste NL- / DE-kooplinks | pending |
| Nieuwe unieke koopbare onderdelen | pending |
| Extra GSC-modeldekking | pending |
| Calls per nieuwe koopmogelijkheid | pending |
| Nieuwe Amazon-kandidaten / bewijsverrijkingen | 500 / 8.600 nieuwe rijen gemeten (repositorylevering) |
| Automatische PR, CI, merge en deployment | pending (run `49919857127` van 16-12 22:22Z was een idempotente skip) |
| Zichtbare kooplinks op productie-onderdeelpagina's | pending |

Bewezen live groei in deze wave is op dit moment **0**; er zijn geen theoretische groeicijfers als resultaat geclaimd.

---

## 8. Testen, release en productie

### 8.1 Lokale checks

| Check | Uitkomst |
|---|---|
| `node --check` op gewijzigde modules/scripts | groen |
| Wave 10H gerichte tests (`tests/wave10h_live_commercial_acceleration.test.js`) | **7/7 geslaagd** |
| Wave 10G (`tests/wave10g_commercial_growth.test.js`) | **6/6 geslaagd** |
| Wave 8N, dual-market expansion, DE-2 activatie | geslaagd |
| `npm run test:gate` | **7/7 geslaagd** |
| `git diff --check` | schoon |
| Lokale `collectBuyablePartsSnapshot()` | `delivery_markets_by_part` aanwezig; 5.512 NL / 3.755 DE |
| Niet-live `dual_market_affiliate_expansion.mjs` | exit 0; `PLAN_AND_AUDIT_ONLY`; productie-first wachtrijen geschreven |

### 8.2 Release

| Onderdeel | Waarde |
|---|---|
| Branch | `freebuff/3bf727302c64121fb383f69f` |
| Release-PR | #422, head `52cae64b04ef90f937ca72978248ce13fb8a9721` |
| Squash-merge op `main` | `2db8fb5a2353f581477346fb6727567d640b6c9e` |
| CI | groen (10 checks: `quality-gate`, 6/6 `node-contract-shard`, `node-contract-tests`, `trust-audit`, `browser-e2e`); GraphQL `mergeStateStatus=CLEAN` |
| Productiecontrole | 2026-12-16 22:46Z: `/api/version` = `2db8fb5a2353f581477346fb6727567d640b6c9e`, deployed_at 22:46:20Z; buyable-snapshot 200 met `delivery_markets_by_part` (7.546 NL / 3.755 DE); `/database-monitor/` en `/onderdeelnummer/00009302247/` HTTP 200 |

Gewijzigde bestanden: `src/affiliate/CommercialSearchQueues.js`, `src/affiliate/ProductionAdmission.js`, `src/affiliate/WorkflowCoordinator.js`, `src/databaseMonitor.js`, `scripts/dual_market_affiliate_expansion.mjs`, nieuw `scripts/wave10h_candidate_evidence_expansion.mjs`, nieuw `tests/wave10h_live_commercial_acceleration.test.js`, `output/wave10h/wave10h_candidate_delivery.json`, `output/wave10h/wave10h_candidate_evidence_expansion.json`, `output/wave10h/wave10h_candidate_evidence_expansion.md`, `output/dual-market/COMMERCIAL_SEARCH_QUEUES.json`, `output/dual-market/DUAL_MARKET_REPORT.json`, `WAVE10H_LIVE_COMMERCIAL_ACCELERATION_REPORT.md`, `docs/AGENT_COORDINATION.md`.

### 8.3 Productiestand als nulmeting

Baseline en na deployment: 2026-12-16 22:31-22:46 UTC, productiecommit `e07ed76` → `2db8fb5` (buyable-snapshot; dekking ongewijzigd).

| Meetpunt | Waarde |
|---|---:|
| eBay ACTIVE (productiestore) | 13.654 |
| Amazon ACTIVE | 3.596 (NL 1.638 / DE 1.958) |
| Unieke koopbare onderdelen NL / DE | 7.546 / 3.755 |
| Catalogusonderdelen zonder enige kooplink | 10.934 |
| Render-dispatcher | `DISABLED (DISPATCHER_DISABLED)` |

Na de deployment gecontroleerd op 2026-12-16 22:46Z: `/api/version` = `2db8fb5a2353f581477346fb6727567d640b6c9e` (deployed_at `2026-12-16T22:46:20.329Z`), `/api/database-monitor/buyable-parts.json` HTTP 200 met `delivery_markets_by_part` (7.546 NL / 3.755 DE; 13.654 eBay / 3.596 Amazon ACTIVE), `/database-monitor/` HTTP 200 en onderdeelpagina `/onderdeelnummer/00009302247/` HTTP 200. De niet-live wachtrijrun op de nieuwe productiesnapshot gaf de gemeten indeling uit §3.3. De dagrun van 17-12 08:30 UTC en de productiecontrole van de kooplinks na die run staan nog open.

---

## 9. Resterende blokkades en volgende run

1. **Live run 17-12-2026 08:30 UTC nog niet uitgevoerd.** Zodra die draait, moeten run-ID, trigger, vijf wachtrijen, API-calls, nieuwe ACTIVE, eerste NL/DE-links, nieuwe unieke koopbare onderdelen, GSC-dekking, calls per nieuwe koopmogelijkheid, automatische PR/CI/merge/deployment en zichtbare productie-kooplinks worden gemeten. Zonder die run blijft live groei onbewezen.
2. **Render-dispatcher staat uit** (`DISABLED`, `DISPATCHER_DISABLED`). De eigenaar moet op Render `EBAY_DAILY_DISPATCH_ENABLED=true` en `EBAY_DAILY_DISPATCH_TOKEN` (GitHub-token met `actions: write`) zetten; daarna start de Render-dispatcher de dagrun. Zolang die ontbreekt, blijft de GitHub-watchdog/geplande cron de trigger.
3. **Kennisbankmap niet gemount** in de sandbox (`ACCESS_UNAVAILABLE`); gebruikt zijn de gecommitte kennisbanksupplement en de eerder geverifieerde kennisbankrun.
4. **Geen Amazon Creators API, SiteStripe of leveranciersfeed**; de 500 nieuwe kandidaten komen uit bestaande archief-, fitment-, supersessie-, documentatie- en productwaarnemingsbronnen.
