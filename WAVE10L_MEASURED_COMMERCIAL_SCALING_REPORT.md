# Wave 10L — Measured Commercial Scaling

**Datum:** 2026-12-25 (gestart 15:20 UTC, afgerond 16:25 UTC)
**Agent:** Agent 2 (Wave 10L)
**Branch:** `freebuff/wave10l-measured-scaling` vanaf `main` `95d4604c23f12130e7878bb91a3ef96c3e4ee47c` (docs-only PR #500 na `a0e3632f`), bijgewerkt met `origin/main` `257e9ff1` (PR #501/#511 van Agent Video Commerce)
**Status:** afgerond, gepubliceerd en gevalideerd: PR #510 (head `ce782966f8b886582cb5dda9b80a806de6f4f95e`, CI run `51813034907` 10/10 groen, squash `d40520077a0f8130a6179fffa1bcea39050398d8`), productie live 16:22:53Z (`/api/version` commit `d4052007`, deployed_at 16:23:07Z, production, database connected/persistent). Coverage na deploy 8.436/8.436 met discrepantie 0; venster `COMMERCIAL_RUN_COMPLETED` met `publication_pending: false`; 19.023 ACTIVE / 8.436 uniek behouden; Amazon 3.600 ongewijzigd; geen nieuwe commerciële batch. Geen Codex Review aangevraagd of als voorwaarde gebruikt; de automatische repository-bot plaatste een opmerking op PR #510, waarvan de ene inhoudelijke bevinding over de muteerbare laatste-run-spiegel is verholpen.

## 1. Samenvatting

- **Dagrun 51758446258 + PR #509 verwerkt:** bewezen succesvolle dagrun (trigger `workflow_dispatch`, gestart 08:52:43Z, job klaar 09:15:27Z), 1.341 eBay Browse-calls, 127 nieuwe repository-aanbiedingen, 119 netto nieuwe live ACTIVE-aanbiedingen, 10 nieuwe unieke koopbare onderdelen, 106 eerste DE-links en 2 eerste NL-links. PR #509 is 09:12:47Z squash-gemerged als `a0e3632f`; geen dubbele batch gestart.
- **Verschil +127 versus +119 verklaard:** de productie-store is een persistente store die al meer aanbiedingen bevatte dan het gecommitte archief. De add-only reconciliatie (`EbayStoreBootstrap.reconcileEbayStoreFromArchive()`) voegt alleen ontbrekende sleutels `(item_id, marketplace, part_number)` toe. Van de 127 nieuwe archiefrijen stonden er 8 al in de persistente store; 119 werden netto nieuw live. Geen verlies en geen dubbeltelling.
- **Discrepantie van 703 onderdelen gecorrigeerd:** dit was een meetfout. `published_unique_parts_with_buy_option` gebruikte de NL-publicatiegate (7.733) terwijl `country_union_unique_parts` de NL+DE-unie meet (8.436). De 703 zijn exact de DE-only onderdelen, allemaal met bron `ebay.de` en zonder Amazon-link. De publicatiegate telt nu de unie van NL- en DE-publicatie; verwacht na deploy: 8.436 / 8.436 en discrepantie 0. Bewijsvoorwaarden zijn niet verzwakt.
- **Ledger duurzaam gemaakt:** record `51758446258` staat niet langer op `RELEASE_PENDING`/`PENDING`, maar op `COMMERCIAL_RUN_COMPLETED` + `publication_status: PUBLISHED` + `pr_number: 509`, met behoud van `recorded_at` en alle runmetrics. Dit is gecorrigeerd met het bestaande recordsysteem zonder nieuwe commerciële batch. De workflow krijgt na de publicatiestap een metadata-only vervolgstap die de PUBLISHED-uitkomst via een aparte PR (`automation/daily-run-outcome-${GITHUB_RUN_ID}`) naar main vastlegt en automatisch merget; die stap start geen eBay-ontdekking en geen nieuwe batch.
- **Budgetverdeling geoptimaliseerd met echte dagruns:** vier geslaagde dagruns in het ledger (14, 15, 16 en 25 december) en acht mislukte dagruns zonder API-bewijs. De 25-12-run levert de eerste route-opbrengstmeting: `NO_DE_LINK` 0,413 eerste DE-link per call versus `NO_BUY_LINK` 0,0172 nieuwe kooplink per call. Zonder vloer zou de gemeten weging `NO_BUY_LINK` van 50% naar 13,36% (187 calls) verlagen en `NO_DE_LINK` naar 76,60% (1.072 calls) tillen. Wave 10L voegt een conditionele ondergrens van **40%** toe voor `NO_BUY_LINK` (560 van 1.400 calls) wanneer voldoende kandidaten beschikbaar zijn (280 onderdelen bij 2 calls per onderdeel). Daarna: `NO_DE_LINK` 50% (700 calls), vijf overige routes elk 2% (28 calls). Zonder voldoende kandidaten wordt de vloer niet toegepast.
- **Quotum en dubbele batches:** limiet 5.000 calls per venster, 400 veiligheidsreserve en maximaal 1.400 calls per autonome batch zijn ongewijzigd. De quotumguard blokkeert een tweede commerciële batch in het venster van 25-12; er is geen nieuwe batch gestart. Ook de geplande catch-up run `51810437595` (trigger `schedule`, 15:55:00Z) werd idempotent overgeslagen: alleen de guard- en skipstappen liepen, alle commerciële stappen zijn `skipped`, 0 API-calls.
- **Amazon-handover afgestemd met Agent 1:** de 28 kandidaten voor de 14 onderdelen zonder enige koopoptie blijven prioriteit 1 en staan nog volledig open in productie (14/14 nog zonder koopoptie). Agent 1 blijft eigenaar van Amazon-matching, Two-Gate, Route A/B/C en activatie; Agent 2 muteert geen Amazon-registers. Geen Creators API gebruikt of vereist; geen wijziging aan bestaande bewijsvoorwaarden. Gemeten Amazon-activaties: **0**; Amazon blijft 3.600 ACTIVE.
- **Behoud van correcte data:** ACTIVE-aanbiedingen, `delivery_markets_by_part`, zoekhistorie en bewijs zijn niet aangepast of verwijderd. De nieuwe tests gebruiken het echte ledger, de echte 25-12-routeprestaties en een synthetische NL/DE-kaart voor de coveragefix.

## 2. Dagrun 51758446258 en PR #509

### 2.1 Run en publicatie

| Onderdeel | Gemeten waarde |
|---|---|
| Run-ID | `51758446258` |
| Workflow / trigger | `Dual Market Affiliate Expansion (NL + DE)` / `workflow_dispatch` |
| Start / job klaar | 2026-12-25T08:52:43Z / 2026-12-25T09:15:27Z, conclusie `success` |
| Stappen | 1 job; alle stappen `success` of `skipped`, 0 mislukt |
| Head / merge | `1c6156c2` → PR #509 squash `a0e3632f` (gemerged 09:12:47Z) |
| Productie na PR #509 | `a0e3632f` live (15:31:25Z); daarna docs-only `95d4604c` (15:49:12Z) met dezelfde aanbiedingsdata |
| API-verbruik | 1.341 Browse-calls: 1.029 search, 312 getItem, 2 OAuth; 1.345 HTTP-calls, 59 cache-hits |
| Quotum | 5.000 → 3.670 resterend; reset 2026-12-26T08:00:00Z |
| Budget | 1.400 gevraagd en afgedwongen; 59 calls ongebruikt |

### 2.2 Gemeten commerciële groei

- **Repository:** 12.821 → 12.948 aanbiedingen = **+127** (125 `EBAY_DE`, 2 `EBAY_NL`; 0 verwijderd).
- **Live productie:** 15.304 → 15.423 eBay ACTIVE = **+119** netto; totaal 18.904 → 19.023 ACTIVE (Amazon onveranderd 3.600).
- **Uniek koopbaar:** 8.426 → 8.436 = **+10** nieuwe unieke koopbare onderdelen.
- **Eerste links:** **106** eerste DE-links en **2** eerste NL-links; **10** eerste-ooit koopbare onderdelen (8 DE-only + 2 NL-only). Van de 106 eerste DE-links gingen 98 onderdelen van NL-only naar beide markten; 8 werden DE-only nieuw. Van de 2 eerste NL-links werden 2 onderdelen NL-only nieuw.
- **Aanvullende bewijzen:** 3 shipping-proof verbeteringen; 130 geactiveerde offers in de commerciële route (127 in de wachtrijfasen, 3 via directe DE-verificatie).

### 2.3 Wachtrijen en routes (start en verbruik)

Starttotalen: `NO_BUY_LINK` 10.054, `NO_NL_LINK` 695, `NO_DE_LINK` 3.885, `CANDIDATE_MISSING_EVIDENCE` 723, `EXTRA_OFFER` 3.846. In-memory lijsten zijn op 5.000 gekapt; de sortering is vóór de kap volledig.

| Route | Calls | Onderdelen | Geactiveerd | Eerste NL | Eerste DE |
|---|---:|---:|---:|---:|---:|
| `NO_BUY_LINK` | 581 | 291 | 10 | 2 | 8 |
| `NO_DE_LINK` | 230 | 230 | 95 | 0 | 95 |
| `NO_NL_LINK` | 52 | 52 | 0 | 0 | 0 |
| `CANDIDATE_MISSING_EVIDENCE` | 70 | 67 | 0 | 0 | 0 |
| `EXTRA_OFFER` | 26 | 26 | 22 extra aanbiedingen | 0 | 0 |
| `seller_sweeps` | 70 | 70 | 0 | 0 | 0 |
| `direct_de_verification` | 70 | 70 | 3 | 0 | 3 |

Commerciële wachtrijfasen samen: 959 calls, 130 geactiveerde offers. Zoekhistorie: 291 `NO_BUY_LINK`, 230 `NO_DE_LINK`, 52 `NO_NL_LINK`, 46 `CANDIDATE_MISSING_EVIDENCE`, 26 `EXTRA_OFFER` (645 vastgelegde onderdeelentries).

## 3. Repositorygroei (+127) versus live groei (+119) en de 703-discrepantie

### 3.1 Verklaring +127 versus +119

| Maat | Waarde |
|---|---:|
| Archief vóór (`1c6156c2`) | 12.821 |
| Archief na (`a0e3632f`) | 12.948 |
| Nieuwe archiefrijen | **+127** |
| Live eBay ACTIVE vóór (baseline 25-12 00:39Z) | 15.304 |
| Live eBay ACTIVE na | 15.423 |
| Live netto groei | **+119** |
| Verschil | **8** |

De persistente productie-store bevatte vóór de run al 15.304 − 12.821 = 2.483 aanbiedingen meer dan het archief; daarna 15.423 − 12.948 = 2.475 (verschil −8). `reconcileEbayStoreFromArchive` is add-only op de samengestelde sleutel `(item_id, marketplace, part_number)`. Van de 127 nieuwe archiefrijen hadden er 8 al zo'n sleutel in de persistente store en werden dus niet nogmaals toegevoegd. De overige 119 werden netto nieuw live.

Opbouw van de 127 archiefrijen: 127 nieuwe rijkeys, 0 verwijderd, 125 `EBAY_DE` + 2 `EBAY_NL`; 127 verschillende item-ID's, waarvan 124 gloednieuwe item-ID's en 3 bestaande item-ID's die een extra DE-marktplaatsrij kregen. Opbouw van de 119 live toevoegingen: 108 nieuwe kooplink-aanbiedingen (106 DE + 2 NL, inclusief de 10 nieuwe unieke onderdelen) + 11 extra aanbiedingen voor onderdelen die al een kooplink hadden. Hetzelfde mechanisme (persistente store plus add-only archiefreconciliatie) is eerder beschreven in `scripts/phase125_reconcile_phase124.mjs` en `PHASE125_EBAY_DUAL_MARKET_WAVE5_REPORT.md`.

### 3.2 De 703-discrepantie

- **Vóór de fix (live):** `store_unique_parts_with_buy_option` 8.436, `published_unique_parts_with_buy_option` **7.733**, `country_union_unique_parts` 8.436, `discrepancy_parts` **703**.
- **Oorzaak:** `publishedBuyableParts` in `src/databaseMonitor.js` riep `selectPublishableEbayOffer()` zonder marktparameter aan; die gate default naar NL-context (`confirmedToNl`). Daardoor telde de publicatiemeting alleen de NL-marktunie (7.733) terwijl de landenunie NL+DE wordt gemeten (8.436).
- **Bewijs dat de 703 echte DE-kooplinks zijn:** van de 8.436 koopbare onderdelen zijn er 703 met `delivery_markets_by_part = ['de']` (DE-only); alle 703 hebben `marketplace_by_part = ['ebay.de']` en geen enkele heeft een Amazon-link. Het zijn dus geen spookonderdelen of niet-gepubliceerde rijen.
- **Fix:** `publishedBuyableParts` gebruikt nu de unie van `selectPublishableMarketEbayRows(ebayActiveRows, 'NL')` en `selectPublishableMarketEbayRows(ebayActiveRows, 'DE')`, plus de actieve Amazon-onderdelen. De publicatiemeting staat daarmee op dezelfde landenbasis als `country_union_unique_parts`. `scripts/wave8n_automerge_helper.mjs` valt terug op `store_unique_parts_with_buy_option` als het publicatieveld ontbreekt.
- **Verwachting na deploy:** `published_unique_parts_with_buy_option` 8.436, `country_union_unique_parts` 8.436, `discrepancy_parts` 0. De NL-only publicatiegate zelf en alle bewijsvoorwaarden blijven ongewijzigd; alleen de meting is gecorrigeerd.

## 4. Duurzame ledgerregistratie na publicatie

### 4.1 Huidig record gecorrigeerd zonder nieuwe batch

Op main stond record `51758446258` nog als `RELEASE_PENDING` met `publication_status: PENDING` en `pr_number: null`, omdat PR #509 werd aangemaakt vóór de publicatie klaar was. De uitvoeringslog en productie bevestigen `PUBLISHED` en merge `a0e3632f`.

Het record is gecorrigeerd met `recordDailyRunOutcome` / `scripts/record_ebay_daily_run_outcome.mjs`: `outcome: COMMERCIAL_RUN_COMPLETED`, `mode: COMMERCIAL`, `reason: PUBLISHED`, `publication_status: PUBLISHED`, `discovery_status: COMPLETED`, `pr_number: 509`, venster `2026-12-25T08:00:00.000Z`. Alle runmetrics (1.341 calls, 127 repository-aanbiedingen, 2 NL / 106 DE / 10 first-any, 3 shipping improvements) en het oorspronkelijke `recorded_at` (`2026-12-25T09:06:55.452Z`) zijn behouden. `output/dual-market/EBAY_DAILY_RUN_OUTCOME.json` is gelijkgetrokken. Er is **geen** nieuwe commerciële batch of herstelrun gestart.

Na de correctie geeft `evaluateDailyRunGuard` voor dit venster `should_run: false` met `DAILY_RUN_ALREADY_COMPLETED_IN_QUOTA_WINDOW`; de watchdog dispatcht niet opnieuw.

### 4.2 Structurele fix in de workflow

`.github/workflows/dual-market-expansion.yml` heeft na `Record successful publication outcome` een nieuwe stap `Persist published run outcome to main (metadata-only)`. De stap:

1. draait alleen als de publicatiestap het ledger/de uitkomstbestand heeft gewijzigd;
2. controleert dat het ledger een afgeronde commerciële uitkomst met `publication_status === 'PUBLISHED'` bevat en weigert anders te publiceren;
3. bewaart alleen `data/affiliate/ebay_daily_run_ledger.json` en `output/dual-market/EBAY_DAILY_RUN_OUTCOME.json`, checkt `origin/main` uit op branch `automation/daily-run-outcome-${GITHUB_RUN_ID}`, commit en pusht alleen die twee bestanden;
4. opent een metadata-PR en merget die via de bestaande `scripts/wave8n_automerge_helper.mjs --auto-merge=true` (zelfde CI-, merge- en productievalidatiepad);
5. roept niet `scripts/dual_market_affiliate_expansion.mjs` aan en gebruikt geen live-vlag; er gaan geen eBay-calls verloren of bij.

Deze vervolgstap is nog niet in een nieuwe live dagrun uitgevoerd (geen dubbele batch); de structuur en de weigering om niet-PUBLISHED vast te leggen zijn met een statische regressietest geborgd. De correctie van 25-12 is via de bestaande recordfunctie in deze release-PR vastgelegd.

## 5. Budgetoptimalisatie op meerdere daadwerkelijke dagruns

### 5.1 Waargenomen dagruns in het ledger

| Venster | Run | Uitkomst | Calls | Nieuwe offers | Eerste NL | Eerste DE |
|---|---|---|---:|---:|---:|---:|
| 14-12 | `49471812522` | `COMMERCIAL_RUN_COMPLETED` | 206 | 4 | 6 | 0 |
| 15-12 | `49531941434` | `COMMERCIAL_RUN_COMPLETED_NO_NEW_OFFERS` | 200 | 0 | 0 | 0 |
| 16-12 | `49762441046` | `COMMERCIAL_RUN_COMPLETED_NO_NEW_OFFERS` | 200 | 0 | 0 | 0 |
| 17-12 t/m 24-12 | 8 runs | `FAILED` (geen API-bewijs, `live_api_calls: null`) | — | — | — | — |
| 25-12 | `51758446258` | `COMMERCIAL_RUN_COMPLETED` / `PUBLISHED` | 1.341 | 127 | 2 | 106 |

De vier geslaagde dagruns samen: 1.947 calls, 131 nieuwe offers (0,0673 offer/call). Vóór 25-12 was dat 4 offers / 606 calls = 0,0066; op 25-12 127 / 1.341 = 0,0947. Route-opbrengst is alleen op 25-12 per route gemeten (eerste run met deze telemetrie; `runs: 1` per route). Daarom blijft de bestaande smoothing met prior (200 calls, 3% yield) actief en is de routeweging niet op één dag overfitting.

### 5.2 Gemeten routeopbrengst 25-12

| Route | Calls | Nieuwe kooplinks | Yield | Oud measured gewicht | Oud calls (1.400) | Nieuw gewicht | Nieuw calls (1.400) |
|---|---:|---:|---:|---:|---:|---:|---:|
| `NO_DE_LINK` | 230 | 95 | 0,4130 | 0,765986 | 1.072 | 0,50 | 700 |
| `direct_de_verification` | 70 | 3 | 0,0429 | 0,021741 | 30 | 0,02 | 28 |
| `NO_BUY_LINK` | 581 | 10 | 0,0172 | 0,133619 | 187 | **0,40** | **560** |
| `seller_sweeps` | 70 | 0 | 0 | 0,019662 | 27 | 0,02 | 28 |
| `NO_NL_LINK` | 52 | 0 | 0 | 0,019664 | 27 | 0,02 | 28 |
| `CANDIDATE_MISSING_EVIDENCE` | 70 | 0 | 0 | 0,019664 | 27 | 0,02 | 28 |
| `EXTRA_OFFER` | 26 | 0 nieuwe links | 0 | 0,019664 | 27 | 0,02 | 28 |

- **Probleem:** de oude `computeMeasuredRouteWeights` had alleen een generieke vloer van 2%. De succesvolle DE-route zou daardoor 76,60% van het budget pakken en `NO_BUY_LINK` terugdringen tot 13,36% (187 calls), terwijl er 10.054 onderdelen zonder enige kooplink openstaan en `NO_BUY_LINK` verantwoordelijk was voor alle 10 nieuwe unieke koopbare onderdelen.
- **Oplossing:** `src/affiliate/CommercialSearchQueues.js` exporteert `NO_BUY_LINK_MINIMUM_SHARE = 0.40` en `NO_BUY_LINK_ESTIMATED_CALLS_PER_PART = 2`. `computeMeasuredRouteWeights` ondersteunt nu `minimumRouteShares`, `availableCandidates` en `minimumShareCandidateRequirements` en projecteert de gemeten gewichten op de ondergrenzen (water-filling; de generieke 2%-vloer blijft bestaan).
- **Conditionele toepassing:** `scripts/dual_market_affiliate_expansion.mjs` geeft de resterende `NO_BUY_LINK`-kandidaten en de benodigde drempel mee. Bij het batchbudget van 1.400 calls is `ceil(1400 × 0,40 / 2) = 280` kandidaten nodig. Na de 25-12-run stonden nog 4.709 kandidaten in de in-memory lijst (van 10.054 totaal), dus de vloer wordt toegepast. Bij te weinig kandidaten (test: 10 beschikbaar versus 280 nodig) wordt de vloer overgeslagen en blijft de gemeten weging gelden; er wordt geen budget gereserveerd dat niet besteed kan worden.
- **Ongewijzigd:** quotumlimiet 5.000 per venster, 400 veiligheidsreserve, maximaal 1.400 calls per autonome batch. `route_weights` en `route_weights_next` rapporteren nu ook `minimum_route_shares` en `candidate_requirements`.

## 6. Amazon-handover afgestemd met Agent 1

- De handover uit Wave 10K (`output/wave10k/wave10k_amazon_handover.json`) blijft leidend: 147 verrijkte rijen / 56 onderdelen, met 28 rijen / 14 onderdelen zonder enige koopoptie als prioriteit 1. De afstemming is vastgelegd in `output/wave10l/wave10l_amazon_alignment.json`.
- **Huidige productiestatus:** de 14 prioriteitsonderdelen staan nog steeds niet in `buyable_part_numbers`/`marketplace_by_part` (14/14 nog zonder koopoptie). Amazon staat nog op 3.600 ACTIVE en 2.180 unieke koopbare onderdelen (0 delta sinds Wave 10K). Daarom is het aantal gemeten Agent 1-activaties **0**.
- **Prioriteit voor Agent 1:** daadwerkelijke activatie van de 28 kandidaten voor deze 14 onderdelen onder de bestaande bewijsvoorwaarden (identiteit, Two-Gate, Route A/B/C, Compatibility First, Activation First). Geen Creators API gebruikt of vereist; geen wijziging aan bewijsvoorwaarden; Agent 2 mutiert geen Amazon-registers. De eBay-kant blijft deze 14 onderdelen via `NO_BUY_LINK` zoeken, maar kan ze niet zelf Amazon-koopbaar maken.

## 7. Behoud van ACTIVE-aanbiedingen, zoekhistorie en bewijs

- Geen wijziging aan `data/affiliate/ebay_offers.json`; de productie-aanbiedingen blijven de bron van waarheid (19.023 ACTIVE, 8.436 unieke koopbare onderdelen).
- `delivery_markets_by_part` en `marketplace_by_part` blijven volledig; de coveragefix telt bestaande DE-publicaties mee en verwijdert niets.
- Zoekhistorie, cooldown, fairness, ACTIVE-status, publicatiegates per land en bewijsvelden zijn niet verzwakt. De nieuwe coverage-unie gebruikt dezelfde bestaande `selectPublishableMarketEbayRows`-gate per markt.
- Geen nieuwe infrastructuur, geen Creators API en geen Codex Review.

## 8. Tests en release

### 8.1 Regressietests

Nieuw: `tests/wave10l_measured_commercial_scaling.test.js`, geregistreerd in `tests/run_current_production_tests.js`.

- Run- en ledgerrecord `51758446258` is `PUBLISHED`/PR #509 met behoud van `recorded_at`; de 25-12-guard en watchdog blokkeren een tweede batch.
- Budget: limiet 5.000/400/1.400, 40%-vloer met voldoende kandidaten (560 calls), 2 calls/onderdeel, 280 kandidaten nodig, DE-route blijft hoger gewogen, vloer niet toegepast bij te weinig kandidaten.
- Coverage: synthetische NL- én DE-only-aanbieding; DE-only is een echte publicatie en de publicatie-unie is gelijk aan de landenunie (geen valse discrepantie).
- Workflow: vervolg-PR alleen na `Record successful publication outcome`, alleen metadata, `wave8n_automerge_helper` met `--auto-merge=true`, geen expansie en geen live API-calls.

Lokale controle: `node --test tests/wave10l_measured_commercial_scaling.test.js` 4/4 groen; gerichte suite (wave10l, wave10h, wave10k, wave10j-recovery, wave8-reconciliation, dual-market-expansion) 33/33 groen; `npm run test:gate` 7/7 groen. De test controleert het historische record uitsluitend in het onveranderlijke ledger; `output/dual-market/EBAY_DAILY_RUN_OUTCOME.json` (de muteerbare laatste-run-spiegel) wordt alleen op consistentie met dat ledger getoetst, zodat een volgende legitieme dagrun de suite niet breekt.

### 8.2 Release en productievalidatie

- **PR:** #510, head `ce782966f8b886582cb5dda9b80a806de6f4f95e`, gemerged 16:21:00Z als squash `d40520077a0f8130a6179fffa1bcea39050398d8`; basis vóór merge `257e9ff1` (main was bijgewerkt met PR #501/#511; docs-conflicten in §12 opgelost zonder andermans regels te verwijderen).
- **CI:** run `51813034907` 10/10 groen: `quality-gate`, 6× `node-contract-shard`, `node-contract-tests`, `trust-audit`, `browser-e2e`.
- **Productie:** `/api/version` commit `d4052007`, environment production, database connected/persistent (schema 4), deployed_at `2026-12-25T16:23:07.386Z`; live waargenomen 16:22:53Z.
- **Data na deploy:** 19.023 ACTIVE (eBay 15.423 / Amazon 3.600), 8.436 unieke koopbare onderdelen, NL 7.733, DE 4.647, beide 3.944, NL-only 3.789, DE-only 703 — exact gelijk aan de basis (0 delta, geen nieuwe commerciële batch).
- **Coveragefix live:** `store_unique_parts_with_buy_option` 8.436, `published_unique_parts_with_buy_option` 8.436, `country_union_unique_parts` 8.436, `discrepancy_parts` **0** (was 703).
- **Venster live:** `window_outcome: COMMERCIAL_RUN_COMPLETED`, `commercial_run_completed: true`, `publication_pending: false`, `window_outcomes.commercial_completed: 1`, `release_pending: 0`. `publication_landed: false` is hier verwacht: die vlag markeert alleen een nog openstaande publicatie die daarna landt; het ledgerrecord staat definitief op `COMMERCIAL_RUN_COMPLETED`/`PUBLISHED`. `failed_runs_total: 8` blijft historisch zichtbaar.
- **Amazon:** 3.600 ACTIVE ongewijzigd (2.180 unieke koopbare onderdelen); de 14 prioriteitsonderdelen zijn nog steeds 14/14 niet koopbaar; 0 gemeten Agent 1-activaties.
- **Productiecontroles:** `de4_production_verification.mjs` 62/62 geslaagd (exit 0); `de3_launch_readiness.mjs` exit 2 met alleen de bestaande tijdwaarschuwing `evidence.de_refresh_runway` (eerste bewijs verloopt 2027-01-04, 10 dagen < 14; geen gevolg van Wave 10L). `/api/version`, `/api/database-monitor/buyable-parts.json` en `/api/database-monitor/coverage.json` gaven HTTP 200.
- **Geen dubbele batch:** de geplande catch-up run `51810437595` (`schedule`, 15:55:00Z, conclusie `success`) werd idempotent overgeslagen: alleen de guard- en skipstappen liepen, alle commerciële stappen zijn `skipped`, 0 API-calls.
- **Automatische botreview:** niet aangevraagd en niet als releasevoorwaarde gebruikt. De bot markeerde dat de test het historische record uit de muteerbare `EBAY_DAILY_RUN_OUTCOME.json` las; de test toetst het historische record nu uitsluitend in het ledger en controleert de spiegel alleen op consistentie met dat ledger. CI opnieuw 10/10 groen op head `ce782966`.

## 9. Bestanden

- **Code:** `src/affiliate/CommercialSearchQueues.js`, `scripts/dual_market_affiliate_expansion.mjs`, `src/databaseMonitor.js`, `scripts/wave8n_automerge_helper.mjs`.
- **Workflow:** `.github/workflows/dual-market-expansion.yml` (metadata-only vastlegging na publicatie).
- **Data:** `data/affiliate/ebay_daily_run_ledger.json` (record `51758446258` gecorrigeerd naar `PUBLISHED`/PR #509), `output/dual-market/EBAY_DAILY_RUN_OUTCOME.json`.
- **Tests:** `tests/wave10l_measured_commercial_scaling.test.js`, `tests/run_current_production_tests.js`.
- **Bewijs:** `output/wave10l/wave10l_production_baseline.json`, `wave10l_dayrun_51758446258.json`, `wave10l_repo_vs_live_reconciliation.json`, `wave10l_budget_optimization.json`, `wave10l_amazon_alignment.json`, `wave10l_release.json`, dit rapport en registratie in `docs/AGENT_COORDINATION.md`.
- **Niet gewijzigd:** `data/affiliate/ebay_offers.json`, Amazon-registers, `TwoGateVerifier`, Route A/B/C, bestaande bewijsvoorwaarden.
