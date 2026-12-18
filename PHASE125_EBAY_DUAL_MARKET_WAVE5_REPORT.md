# Fase 125 — eBay NL/DE Coverage Expansion, Wave 5

**Datum:** 2026-12-18 (UTC)
**Repository:** `gel2701/stihl-decoder`
**Productie:** `https://www.stihldecoder.nl` (Render)
**Branch:** `freebuff/phase125-ebay-dual-market-wave5`
**Release-PR:** [#443](https://github.com/gel2701/stihl-decoder/pull/443) (squash-merge)
**Productiecommit:** `99705838d8356c4018f3ba0f87dc19e64576965f`
**CI:** groen — run `50209865482` (10/10 jobs geslaagd)
**Campagne:** `5339245312` (EPN, ongewijzigd)
**Kill-switch:** `EBAY_ENABLED=true` alleen voor de geautoriseerde live run en import; geen quotumomzeiling.

---

## 1. Samenvatting

Fase 125 bouwt voort op de bestaande eBay-engine, clients, evidence registry, importer en checkpoints. Er is geen nieuwe affiliate-engine of bewijsarchitectuur gebouwd en er is geen massale hercontrole van oude REVIEW-kandidaten uitgevoerd.

De nieuwe werkvoorraad bevat **750 canonieke onderdelen** (500 P0, 250 P1, 0 P2), met uitsluiting van **1.400 onderdelen uit Fase 121–124**. Daarvan zijn **585 onderdelen live onderzocht** in 24 batches van maximaal 25; de resterende **162 checkpoints** blijven hervatbaar. Drie onderdelen zijn offline hersteld uit opgeslagen bewijs (0 API-calls).

De add-only import voegde **94 ACTIVE eBay-aanbiedingen** toe (84 nieuwe onderdelen + 10 extra aanbiedingen). Op productie groeide de unieke dekking van **7.691 naar 7.775 onderdelen (+84)**:

- **Nederland:** 7.620 → **7.631** (+11)
- **Duitsland:** 3.842 → **3.916** (+74)
- **Gecombineerd:** 7.691 → **7.775** (+84)

Alle **94 nieuwe aanbiedingen** zijn op productie gecontroleerd op zowel de NL-pagina als de DE-pagina (**188 pagina's, 94/94 PASS**). Alle **157 eerdere ACTIVE aanbiedingen** uit Fase 123 en 124 zijn behouden (**157/157 PASS**). Amazon bleef ongewijzigd op **3.600 ACTIVE aanbiedingen / 2.180 onderdelen**.

---

## 2. Nulmeting en bronnen

De definitieve nulmeting is de productiestand gemeten op **2026-12-18T01:41Z** op productiecommit `192a8540dca179b9da4307be2b3ce29e83338dde` (historische Fase 124-referentie en productiemeting vallen samen).

| Meetwaarde | Historisch na Fase 124 | Productie gemeten vóór Fase 125 |
|---|---:|---:|
| Canonieke STIHL-onderdelen | 18.480 | 18.480 |
| Uniek koopbaar gecombineerd | 7.691 | **7.691** |
| Uniek koopbaar NL | 7.620 | **7.620** |
| Uniek koopbaar DE | 3.842 | **3.842** |
| Alleen NL koopbaar | 3.849 | **3.849** |
| Alleen DE koopbaar | 71 | **71** |
| Beide landen koopbaar | 3.771 | **3.771** |
| Geen van beide landen koopbaar | 10.789 | **10.789** |
| eBay ACTIVE productie (aanbiedingen / onderdelen) | 13.835 / 6.220 | **13.835 / 6.220** |
| Amazon ACTIVE productie (aanbiedingen / onderdelen) | 3.600 / 2.180 | **3.600 / 2.180** |
| eBay Browse-quota resterend | 2.830 (historisch) | **2.500** (live gemeten 01:41Z) |

Gelezen en gebruikt: `AGENTS.md`, `.agents/skills/stihldecoder-quality-gate/SKILL.md`, `docs/RELEASE_MERGE_PROTOCOL.md`, de Fase 123/124-rapporten, `output/phase124/live_results.json`, `output/phase124/checkpoint_index.json`, `output/phase124/live/ebay_import_receipt.json`, plus de actuele productie-`/api/version` en `buyable-parts.json`.

---

## 3. Verklaring van de twee administratieve verschillen uit Fase 124

### Verschil A — eBay ACTIVE-tellingen (119 archief vs 101 productie)

**Status:** `EXPLAINED_EXISTING_PRODUCTION_RECORDS_COMPOSITE_KEY_DEDUP`
**Bewijs:** `output/phase125/phase124_reconciliation.json`, `network_calls: 0` (geen nieuwe API-calls voor dit onderzoek).

De productie-persistente store bevatte vóór Fase 124 al **2.568 meer ACTIVE aanbiedingen** dan het gecommitte archief. Bij deployment streamt de bestaande add-only `EbayStoreBootstrap` het archief en voegt alleen records toe waarvan de composite key (`part_number|marketplace|item_id`) nog ontbreekt. Van de 118 live archieftoevoegingen in Fase 124:

- 70 waren `EBAY_DE`: alle 70 nieuw in productie.
- 48 waren `EBAY_NL`: **18 bestonden al** in de persistente productiestore; 30 waren nieuw.
- 30 + 70 = 100 live productietoevoegingen; met 1 offline toevoeging = **101** effectieve productie-ACTIVE.
- Het gat tussen persistente store en archief daalde exact met 18 (2.568 → 2.550).
- Twee bestaande `EBAY_NL`-records kregen via merge NL-bewijs; daarom is de NL-publishable delta 41 (30 nieuw + 9 DE→NL cross-border + 2 upgrades) en de dual-market delta 11 (9 + 2).

Alle vier rekencontroles in `arithmetic_check` zijn `true`. Geen ACTIVE verwijderd, geen registry gereset.

### Verschil B — API-quotum (2.179 lokaal vs 2.170 extern)

**Status:** `EXPLAINED_ANALYTICS_COUNTER_LAG_AND_PRECOMPLETED_TIMING`
**Bewijs:** `output/phase125/phase124_reconciliation.json`, `output/phase124/**` (0 nieuwe calls).

De lokale teller telt daadwerkelijke Browse-HTTP-requests (search + `getItem`; de client voegde geen retries toe). De externe Analytics API (`/developer/analytics/v1_beta/rate_limit`) telt in grove, vertraagde stappen. Van de 2.179 lokale calls waren 8 calls van twee pre-completed testonderdelen om 08:36:48–52Z, vóór de quotummeting om 08:36:59Z die nog count 1 toonde. De hoofdrun logde 2.171 calls; de som van de 22 batch-deltas van Analytics was 2.169 (netto −2; per-batch verschillen −12 tot +6). De 8 vroege calls plus 2 calls meetvertraging verklaren het verschil van 10 tussen lokaal 2.179 en de Analytics-increment van 2.169; de eindcount 2.170 bevat de bestaande 1 call. Alle drie rekencontroles zijn `true`. Dit is meetvertraging/aggregatie, geen ontbrekende Browse-request.

---

## 4. Actueel eBay-quotum en veiligheidsreserve

| Moment | Limiet | Count | Resterend | Reset |
|---|---:|---:|---:|---|
| Vóór run (2026-12-18T01:42:52Z) | 5.000 | 2.500 | **2.500** | 2026-12-18T08:00:00Z |
| Run-eind (2026-12-18T02:19:11Z) | 5.000 | 4.880 | **120** | 2026-12-18T08:00:00Z |
| Hermeting direct daarna (02:19:44Z) | 5.000 | 4.890 | **110** | 2026-12-18T08:00:00Z |

- **Reserve:** 120 calls; bruikbaar budget vóór de run: **2.380**.
- **Calls gelogd:** 2.399 lokaal (2.170 search + 229 `getItem`; 0 `getItems`).
- De run stopte met `QUOTA_BUDGET_REACHED` toen de live meting 120 resterend aangaf. De directe hermeting toonde 110 resterend door de bekende Analytics-nauwkeurigheid/vertraging; er zijn daarna **geen verdere live calls** uitgevoerd en de reserve is niet omzeild.
- **HTTP 429:** niet waargenomen. **Blocked:** `false`.
- **Gelijktijdige eBay-workers:** geen actieve workflow-run bij start (eerdere geplande workflows waren completed). Beschikbare marktplaatsen: **eBay.nl en eBay.de**; `buy.browse.item.bulk` is niet gebruikt (0 calls).

---

## 5. Werkvoorraad en prioriteiten

| Prioriteit | Definitie | Beschikbaar | Geselecteerd |
|---|---|---:|---:|
| **P0** | In geen van beide landen koopbaar | 9.684 | **500** |
| **P1** | Wel NL, niet DE | 3.640 | **250** |
| **P2** | Wel DE, niet NL | 0 | **0** |
| **Totaal** | | | **750** |

- **Uitsluiting:** 1.400 onderdelen uit Fase 121–124 (250 + 500 + 650); 3.756 both-buyable onderdelen uitgesloten; 0 overlap met eerdere werkvoorraden.
- **P2-toelichting:** alle 71 DE-only-onderdelen zijn al in Fase 121–124 onderzocht. Daarom is P2 = 0 en is de 10%-P2-ruimte naar P0/P1 verdeeld met behoud van de 60:30-verhouding (500 P0 : 250 P1).
- **Secundaire signalen:** 7 geselecteerde onderdelen met herhaalde first-party zoeklinkklikken (P3), 489 met GSC-vraag (P4), plus technische informatie en modelrelaties.
- **Herstelvoorraad:** bestaande REVIEW/NEEDS_EVIDENCE-kandidaten blijven apart (828 kandidaten uit Fase 123-reviewronde, 588 live reviewkandidaten uit Fase 124, 1.722 in het NEEDS_EVIDENCE-ledger). Geen oude reviewronde opnieuw uitgevoerd.

---

## 6. Hergebruik van bestaande kandidaatdata (offline, 0 API-calls)

Op de nieuwe werkvoorraad stonden 24 opgeslagen NEEDS_EVIDENCE-kandidaten op 12 geselecteerde onderdelen. Deze zijn offline opnieuw beoordeeld met bestaand bewijs:

- **24 geëvalueerd**, **0 API-calls**.
- **3 ACCEPT** (`11211625010`, `11246641001`, `41281824504`), alle eBay.nl, matchtype `EXACT_PART_NUMBER_WITH_CORROBORATION`, NL-levering `SHIPS_TO_NL_CONFIRMED`, DE `SHIPPING_UNKNOWN`.
- **21 REVIEW** (onvoldoende/onbekend bewijs; niet opnieuw live gezocht).
- De 3 herstelde aanbiedingen zijn niet in de live checkpointwachtrij opgenomen en zijn add-only geïmporteerd in de 94 ACTIVE aanbiedingen.

---

## 7. Live acquisitie — batchresultaten

- **Batchgrootte:** max 25; **24 batches** uitgevoerd (batch 24 gestopt op het quotumbudget na 10 onderdelen).
- **Live onderzocht:** **585 onderdelen**; **162 open checkpoints** resteren (waaronder 1 `DEFERRED_QUOTA`).
- **Calls:** 2.399 totaal = 2.170 search + 229 `getItem`; **gemiddeld 4,10 calls per live onderzocht onderdeel** (Fase 124: 4,03; de P0-meerderheid vroeg beide marktplaatsen).
- **Beslissingen live:** 140 ACCEPT, 81 REVIEW, 164 REJECT, 200 NO_LISTING_FOUND, 1 DEFERRED_QUOTA. Inclusief 3 offline hersteloffers: **143 ACTIVE aanbiedingen in de run store**.
- **Geen dubbellevering:** per land afzonderlijk bewijs; geen NL-only link als DE-link en geen DE-only link als NL-link.

### Batchoverzicht

| Batch | Onderzocht | Calls | ACCEPT | REVIEW | REJECT | Geen listing | Quota rest | Bijzonder |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| batch_01 | 25 | 111 | 4 | 6 | 8 | 7 | 2.390 | |
| batch_02 | 25 | 110 | 10 | 0 | 4 | 11 | 2.280 | |
| batch_03 | 25 | 111 | 8 | 3 | 3 | 11 | 2.170 | |
| batch_04 | 25 | 107 | 5 | 1 | 16 | 3 | 2.070 | |
| batch_05 | 25 | 105 | 1 | 3 | 10 | 11 | 1.960 | |
| batch_06 | 25 | 112 | 7 | 4 | 9 | 5 | 1.850 | |
| batch_07 | 25 | 103 | 2 | 1 | 8 | 14 | 1.740 | |
| batch_08 | 25 | 109 | 6 | 2 | 3 | 14 | 1.630 | |
| batch_09 | 25 | 105 | 4 | 1 | 13 | 7 | 1.530 | |
| batch_10 | 25 | 106 | 1 | 5 | 10 | 9 | 1.430 | |
| batch_11 | 25 | 110 | 3 | 5 | 7 | 10 | 1.320 | |
| batch_12 | 25 | 104 | 2 | 2 | 8 | 13 | 1.210 | |
| batch_13 | 25 | 102 | 1 | 1 | 5 | 18 | 1.110 | |
| batch_14 | 25 | 105 | 2 | 3 | 4 | 16 | 1.010 | |
| batch_15 | 25 | 110 | 8 | 2 | 4 | 11 | 900 | |
| batch_16 | 25 | 102 | 2 | 0 | 15 | 8 | 800 | |
| batch_17 | 25 | 108 | 0 | 8 | 9 | 8 | 690 | |
| batch_18 | 25 | 115 | 11 | 3 | 5 | 6 | 580 | |
| batch_19 | 25 | 107 | 4 | 3 | 8 | 10 | 470 | |
| batch_20 | 25 | 104 | 3 | 1 | 14 | 7 | 360 | |
| batch_21 | 25 | 75 | 18 | 7 | 0 | 0 | 290 | P1, 3 calls/onderdeel |
| batch_22 | 25 | 75 | 20 | 5 | 0 | 0 | 220 | P1 |
| batch_23 | 25 | 73 | 12 | 11 | 1 | 1 | 150 | P1 |
| batch_24 | 10 | 30 | 6 | 4 | 0 | 0 | 120 | 1 DEFERRED_QUOTA, gestopt op budget |
| **Totaal** | **585** | **2.399** | **140** | **81** | **164** | **200** | | **1 DEFERRED_QUOTA** |

Volledige batchbestanden: `output/phase125/live/batches/batch_01.json` t/m `batch_24.json`; samenvatting: `output/phase125/live/acquisition_summary.json`.

---

## 8. Importbewijs (add-only)

**Bron:** `output/phase125/live/ebay_import_receipt.json`

| Classificatie | Aantal |
|---|---:|
| Gemeten aanbiedingen | 143 |
| Al ACTIVE (zelfde listing) | 44 |
| Onderdeel al koopbaar (extra aanbieding) | 15 |
| — extra zichtbaar | 10 |
| — extra slot gevuld | 5 |
| Klaar voor activatie | **84** |
| NEEDS_EVIDENCE | 0 |
| REJECTED | 0 |

- **Geselecteerd:** 94 records voor 94 unieke onderdelen (84 nieuwe productieonderdelen + 10 extra aanbiedingen op al koopbare onderdelen; 10 extra NL, 0 extra DE).
- **Uitgevoerd:** `added: 94`, `updated: 0`, `conflicts: 0`, `rejected_by_gate: 0`, `verified: true`.
- **Archief:** 11.285 → **11.379 ACTIVE** (+94); NL-aanbiedingen 7.165 → 7.185 (+20); DE-aanbiedingen 4.120 → 4.194 (+74); actieve archiefonderdelen 4.243 → **4.336**.
- **Nieuwe ACTIVE per marktplaats:** 20 `EBAY_NL` + 74 `EBAY_DE` = **94**.
- **Bestaande ACTIVE met extra landdekking (upgrades):** **0**; bestaande records zijn niet gedowngraded of verwijderd.
- **Landbewijs:** nieuwe NL-aanbiedingen hebben `ships_to_nl=true`, `affiliate_url_de=null` (voor zover geen DE-bewijs); nieuwe DE-aanbiedingen hebben `ships_to_de=true`, `ships_to_nl=false`, `affiliate_url_nl=null`. Alle affiliate-URL's dragen `campid=5339245312`.

---

## 9. Productiecontrole na deployment

**Productiecommit:** `99705838d8356c4018f3ba0f87dc19e64576965f`
**`/api/version`:** commit `99705838…`, `deployed_at` 2026-12-18T02:38:26.030Z
**Productiesnapshot:** 2026-12-18T02:38:38.896Z
**Bewijs:** `output/phase125/live/production_checks.json`, `output/phase125/live/buyable_after.json`

| Controle | Resultaat |
|---|---|
| Nieuwe aanbiedingen gecontroleerd (data + HTML) | 94 |
| NL-pagina's gecontroleerd (HTTP + link + campagne + badge) | 94 |
| DE-pagina's gecontroleerd (HTTP + link + campagne + badge) | 94 |
| Geslaagd / mislukt | **94 / 0** |
| Retentie eerdere ACTIVE (Fase 123 + 124 offline + live) | **157 / 157 PASS** |
| NL-dekking verloren | nee (`no_nl_loss: true`) |
| DE-dekking verloren | nee (`no_de_loss: true`) |
| Gecombineerde dekking verloren | nee (`no_combined_loss: true`) |
| Amazon ongewijzigd | ja — 3.600 aanbiedingen / 2.180 onderdelen |

Gecontroleerde publicatieregels: directe NL-link alleen met NL-levering; directe DE-link alleen met DE-levering; geen NL-only link/badge als DE-kooplink; geen DE-only link als NL-kooplink; campagne `5339245312` aanwezig op iedere nieuwe kooplink; zoekfallbacks krijgen geen bevestigde verzendbadge; eerder bevestigd landbewijs blijft behouden via `mergeEbayOfferRecord`.

### Productie-snapshot versus archief

De archieftoevoeging is 94 ACTIVE. De productie-snapshot groeide van 13.835 naar **13.927** ACTIVE aanbiedingen (+92); de persistente store bevatte 2 van de 94 archieftrecords al op composite key (het gat tussen persistente store en archief daalt van 2.550 naar 2.548). De netto unieke productiedekking groeide met **84 onderdelen** (eerste gecombineerde koopmogelijkheden), precies gelijk aan de gemeten eerste-NL/DE-unie. Productie actieve eBay-onderdelen: 6.220 → **6.309**.

---

## 10. Marktdekkingssnapshot (productie gemeten)

| KPI | Productie vóór Fase 125 | Productie na Fase 125 | Delta |
|---|---:|---:|---:|
| Canonieke STIHL-onderdelen | 18.480 | 18.480 | 0 |
| Uniek koopbaar gecombineerd | 7.691 | **7.775** | **+84** |
| Uniek koopbaar NL | 7.620 | **7.631** | **+11** |
| Uniek koopbaar DE | 3.842 | **3.916** | **+74** |
| Alleen NL koopbaar | 3.849 | **3.859** | +10 |
| Alleen DE koopbaar | 71 | **144** | +73 |
| Beide landen koopbaar | 3.771 | **3.772** | +1 |
| Geen van beide landen koopbaar | 10.789 | **10.705** | −84 |
| eBay ACTIVE productie (aanbiedingen) | 13.835 | **13.927** | +92 |
| eBay ACTIVE productie (onderdelen) | 6.220 | **6.309** | +89 |
| eBay ACTIVE archief (aanbiedingen) | 11.285 | **11.379** | +94 |
| Amazon ACTIVE productie (aanbiedingen / onderdelen) | 3.600 / 2.180 | **3.600 / 2.180** | 0 |

Eerste koopmogelijkheden nieuw in Fase 125: **11 NL**, **74 DE**, **84 gecombineerd**. Eén onderdeel (`42821400602`) leverde zowel een eerste NL- als een eerste DE-mogelijkheid; daarom is 11 + 74 = 85 en de unie 84.

---

## 11. Verplichte meetpunten

| Meetpunt | Resultaat |
|---|---|
| Actuele quota vóór/na | Vóór **2.500** resterend (count 2.500, limiet 5.000, reset 08:00Z); na run **120** resterend (count 4.880); directe hermeting **110** resterend (count 4.890); reserve 120, 0× HTTP 429 |
| Onderdelen geselecteerd | **750** (500 P0, 250 P1, 0 P2) |
| Onderdelen daadwerkelijk onderzocht | **585 live** (+ 3 offline hersteld zonder API-calls = 588 geraakt) |
| Open checkpoints | **162** (na 585 afgeronde live checkpoints; 1 DEFERRED_QUOTA) |
| Browse API-calls | **2.399** (2.170 search + 229 `getItem` + 0 `getItems`) |
| Calls per onderdeel | **4,10** (2.399 / 585) |
| REVIEW-kandidaten met nieuw bewijs | **3** van de 24 opgeslagen kandidaten op de nieuwe werkvoorraad (21 bleven REVIEW; 0 API-calls) |
| NEEDS_EVIDENCE → ACCEPT | **3** (`11211625010`, `11246641001`, `41281824504`) |
| Nieuwe ACCEPT eBay.nl | **69** aanbiedingen (live + offline run store) |
| Nieuwe ACCEPT eBay.de | **74** aanbiedingen |
| Nieuwe ACTIVE eBay.nl | **20** archiefrecords toegevoegd (21 nieuwe NL-leverbare ACTIVE offer-rijen incl. 1 EBAY_DE cross-border) |
| Nieuwe ACTIVE eBay.de | **74** archiefrecords toegevoegd |
| Nieuwe eerste NL-koopmogelijkheden | **11** |
| Nieuwe eerste DE-koopmogelijkheden | **74** |
| Nieuwe eerste gecombineerde koopmogelijkheden | **84** |
| Bestaande ACTIVE met extra landdekking | **0** |
| Alleen NL koopbaar | **3.859** |
| Alleen DE koopbaar | **144** |
| Beide landen koopbaar | **3.772** |
| Geen van beide landen koopbaar | **10.705** |
| Unieke koopbare onderdelen NL | **7.631** |
| Unieke koopbare onderdelen DE | **3.916** |
| Unieke koopbare onderdelen gecombineerd | **7.775** |
| Totale ACTIVE eBay | **13.927** productie (archief **11.379**) |
| Totale ACTIVE Amazon | **3.600** aanbiedingen / **2.180** onderdelen (ongewijzigd) |
| Productiepagina's NL gecontroleerd | **94** |
| Productiepagina's DE gecontroleerd | **94** |
| Administratief verschil ACTIVE verklaard | **Ja** — `EXPLAINED_EXISTING_PRODUCTION_RECORDS_COMPOSITE_KEY_DEDUP`: 18 van de 48 nieuwe NL-archiefrecords bestonden al in de persistente store; 30 nieuw + 70 DE = 100 live (+1 offline = 101); gap 2.568 → 2.550 |
| Administratief verschil API-calls verklaard | **Ja** — `EXPLAINED_ANALYTICS_COUNTER_LAG_AND_PRECOMPLETED_TIMING`: 8 pre-completed calls + 2 calls meetvertraging verklaren 2.179 lokaal vs 2.170 extern; 0 extra calls gemaakt |
| Bestaande ACTIVE behouden | **Ja** — 0 verwijderd, 0 updates/conflicten; retentie **157/157 PASS** op productie |
| CI-status | **Groen** — GitHub Actions run `50209865482`, 10/10 jobs geslaagd |
| PR-nummer | **#443** (release PR; squash-merge naar `main`) |
| Productiecommit | **`99705838d8356c4018f3ba0f87dc19e64576965f`** |

---

## 12. Tests en release

- **Fase 125-gericht:** `tests/phase125_dual_market_wave5.test.js` — 7/7 geslaagd (werkvoorraad zonder herhaling, P0/P1/P2, quota/checkpoints, opslagbewijs, matching/MPN/producttype/kits, afzonderlijk NL/DE-bewijs, add-only import, retentie, badges/fallbacks, eerste kooplinks, Amazon ongewijzigd, reconciliatie, productiecontrole).
- **Regressie:** `tests/phase122_first_buy_link_wave2.test.js` 9/9, `tests/phase124_dual_market_expansion.test.js` 7/7; archieftellingen bijgewerkt naar 11.379 ACTIVE / 4.336 actieve onderdelen.
- **`npm run test:gate`:** 7/7 geslaagd.
- **CI:** run `50209865482` — 10/10 jobs groen (quality-gate, trust-audit, browser-e2e, 6 contract-shards, node-contract-tests).
- **Release:** PR #443 CI groen, squash-merge `99705838d8356c4018f3ba0f87dc19e64576965f`, Render-deployment live om 2026-12-18T02:38:26Z; productie-HTML en -snapshot gecontroleerd.

## 13. Machineleesbare bewijzen en artefacten

- Hoofdresultaten: `output/phase125/phase125_results.json`, `output/phase125/live_results.json`
- Batchresultaten: `output/phase125/live/batches/batch_01.json` … `batch_24.json`, `output/phase125/live/acquisition_summary.json`
- Checkpoints: `output/phase125/checkpoints/*.json` (747), `output/phase125/live/checkpoints/*.json` (585), `output/phase125/checkpoint_index.json`, `output/phase125/live/checkpoint_index_after.json`
- Importbewijs: `output/phase125/live/ebay_import_receipt.json`
- Productiecontrole: `output/phase125/live/production_checks.json`, `output/phase125/live/buyable_before_import.json`, `output/phase125/live/buyable_after.json`, `output/phase125/live/version_after.json`
- Nulmeting en dekking: `output/phase125/coverage_baseline.json`, `output/phase125/buyable_before.json`, `output/phase125/coverage_public_before.json`
- Reconciliatie Fase 124: `output/phase125/phase124_reconciliation.json`
- Werkvoorraad en hergebruik: `output/phase125/commercial_workstock.json`, `output/phase125/phase125_workstock_candidates.json`, `output/phase125/workstock_summary.json`, `output/phase125/review_reevaluation.json`, `output/phase125/offline_recovery.json`, `output/phase125/recovery_stock.json`
- Quotum: `output/phase125/quota_gate.json`, `output/phase125/quota_before.json`, `output/phase125/live/quota_after.json` (run-eindmeting 120; losse hermeting 02:19:44Z gaf 110)
- Scripts: `scripts/phase125_preflight.mjs`, `scripts/phase125_ebay_acquisition.mjs`, `scripts/phase125_import_live.mjs`, `scripts/phase125_verify_live_production.mjs`, `scripts/phase125_build_live_results.mjs`, `scripts/phase125_reconcile_phase124.mjs`
- Test: `tests/phase125_dual_market_wave5.test.js`

## 14. Restvoorraad en vervolg

162 checkpoints van de nieuwe werkvoorraad staan open (output/phase125/live/checkpoint_index_after.json). De resterende werkvoorraad wordt niet opnieuw aangemaakt; hervatten kan met de bestaande `EbayResumablePartSearch`/checkpointflow na de volgende quotumreset (2026-12-18T08:00Z) en met respect voor de veiligheidsreserve van 120 calls. De bestaande P0-onderdelen houden voorrang; P1-onderdelen richten zich op de ontbrekende DE-levering. Oude REVIEW/NEEDS_EVIDENCE-kandidaten blijven in de afzonderlijke herstelvoorraad en worden alleen opnieuw beoordeeld wanneer nieuw bewijs beschikbaar komt.
