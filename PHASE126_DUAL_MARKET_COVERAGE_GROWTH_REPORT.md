# Fase 126 — Complete Wave 5 & Dual-Market Growth

**Datum:** 2026-12-18 (UTC)
**Repository:** `gel2701/stihl-decoder`
**Productie:** `https://www.stihldecoder.nl` (Render)
**Branch:** `freebuff/phase126-dual-market-growth`
**Release-PR:** [#445](https://github.com/gel2701/stihl-decoder/pull/445) (squash-merge)
**Productiecommit:** `94dd799d154b519532ed1ae22fd12edd4debd85d`
**Nulmeting-commit:** `76dcd369be90cf555a39a539d233f9ddf418b404`
**CI:** groen — run `50216932818` (10/10 jobs geslaagd)
**Campagne:** `5339245312` (EPN, ongewijzigd)
**Status:** `BLOCKED_BY_BROWSE_QUOTA_BELOW_SAFETY_RESERVE` — offline werk uitgevoerd, 0 live Browse-calls, 0 nieuwe kooplinks, bestaande dekking behouden.

---

## 1. Samenvatting

De werkelijke productiestand en het werkelijke eBay-quotum zijn op **2026-12-18 om 03:23 UTC** gemeten. Het Browse-quotum stond op **100 resterend** (limiet 5.000, gebruikt 4.900, reset gepland `2026-12-18T08:00:00Z`). Dat ligt onder de vaste veiligheidsreserve van **120 calls**. De geplande resetdatum is niet als bewijs gebruikt: de gemeten teller is bepalend. Daarom zijn **0 Browse search-/getItem-calls** uitgevoerd en is geen quotumomzeiling toegepast.

De 585 reeds in Fase 125 afgeronde checkpoints zijn overgeslagen. De **162 open checkpoints** (alle P1: NL koopbaar, DE ontbreekt) zijn gecontroleerd, als `PENDING_QUOTA` bewaard en voorzien van de quotumblokkade en resterende zoekstappen (162 × `EBAY_NL:DE` + 162 × `EBAY_DE:DE`, 324 open queries). Er zijn **0 checkpoints live hervat** en **0 afgerond** wegens de blokkade.

Bestaand bewijs is offline hergebruikt met de bestaande `EbayHighVolumeEngine` en `EbayEvidenceRegistry`: **21 kandidaten op 9 onderdelen** (17 opgeslagen NEEDS_EVIDENCE-kandidaten + 4 extra itemdetails uit het bestaande evidence-register) zijn geëvalueerd met **0 API-calls**. Alle 21 blijven **REVIEW / NEEDS_EVIDENCE**; er zijn **0 ACCEPT** en **0 REJECT**. De belangrijkste ontbrekende bewijzen zijn productidentiteit/MPN/modelcorroboratie en **DE-levering** (`SHIPPING_TO_DE`). Er is geen massale hercontrole van oude REVIEW-kandidaten uitgevoerd.

Omdat het bruikbare API-budget **0** is, is conform sectie 6 **geen nieuwe werkvoorraad van 750 onderdelen geselecteerd**; de 2.150 onderdelen uit Fase 121–125 blijven uitgesloten. De 162 open checkpoints blijven de hervatbare voorraad.

De add-only import had **0 aanbiedingen** toe te voegen: archief blijft **11.379 ACTIVE / 4.336 onderdelen**. Alle **251/251** eerder geïmporteerde ACTIVE-aanbiedingen zijn behouden. De productie-snapshot na deploy `94dd799d` bevestigt dezelfde dekking: **NL 7.631, DE 3.916, gecombineerd 7.775** (delta **0**). Amazon bleef ongewijzigd op **3.600 ACTIVE-aanbiedingen / 2.180 onderdelen**.

---

## 2. Verplichte meetpunten

| Meetpunt | Resultaat |
|---|---|
| Actuele quota vóór/na | Vóór **100** resterend (limiet 5.000, count 4.900, gemeten 03:23:33Z); na hermeting **100** resterend (count 4.900, 03:23:35Z); reset `2026-12-18T08:00:00Z`; **0** HTTP 429; `blocked:false`; 0 Browse-calls gebruikt; reserve 120 gerespecteerd |
| Fase 125-checkpoints hervat | **162** geladen en gecontroleerd (alle P1, beide DE-doelen: 162 × `EBAY_NL:DE` + 162 × `EBAY_DE:DE`); **0** live hervat wegens quotumblokkade; 585 afgeronde checkpoints **overgeslagen** zonder calls |
| Fase 125-checkpoints afgerond | **0** (geen live uitvoering mogelijk; 162 blijven open) |
| Nog open checkpoints | **162** (alle als `PENDING_QUOTA` bewaard in `output/phase126/checkpoints/`) |
| Nieuwe werkvoorraad geselecteerd | **0** — selectie overgeslagen: bruikbaar API-budget 0 bij reserve 120; uitsluiting Fase 121–125 blijft 2.150 onderdelen |
| Nieuwe onderdelen daadwerkelijk onderzocht | **0 live**; daarnaast **9 bestaande open onderdelen** offline gecontroleerd (21 kandidaten, 0 API-calls) |
| Onderzoeksbatches | **0** (geen live batches gestart) |
| Browse API-calls gebruikt | **0** (0 search, 0 `getItem`, 0 `getItems`; quota-analytics zijn read-only en tellen niet als Browse-call) |
| Calls per onderdeel | **n.v.t.** (0 calls / 0 live onderzochte onderdelen) |
| NEEDS_EVIDENCE → ACCEPT | **0** van 21 offline geëvalueerde kandidaten (17 opgeslagen NEEDS_EVIDENCE + 4 registerdetails); 21 blijven NEEDS_EVIDENCE/REVIEW |
| Nieuwe ACCEPT eBay.nl | **0** |
| Nieuwe ACCEPT eBay.de | **0** |
| Nieuwe ACTIVE eBay.nl | **0** |
| Nieuwe ACTIVE eBay.de | **0** |
| Nieuwe unieke eBay-onderdelen | **0** |
| **Nieuwe eerste NL-koopmogelijkheden** | **0** |
| **Nieuwe eerste DE-koopmogelijkheden** | **0** |
| **Nieuwe eerste gecombineerde koopmogelijkheden** | **0** |
| Extra ACTIVE op reeds koopbare onderdelen | **0** |
| Alleen NL koopbaar | **3.859** (ongewijzigd) |
| Alleen DE koopbaar | **144** (ongewijzigd) |
| Beide landen koopbaar | **3.772** (ongewijzigd) |
| Geen van beide landen koopbaar | **10.705** (ongewijzigd) |
| Unieke koopbare onderdelen NL | **7.631** (ongewijzigd) |
| Unieke koopbare onderdelen DE | **3.916** (ongewijzigd) |
| Unieke koopbare onderdelen gecombineerd | **7.775** (ongewijzigd; geen groei boven 7.775 mogelijk zonder quotum of geldig offline DE-bewijs) |
| eBay ACTIVE productie | **13.927** aanbiedingen / **6.309** onderdelen (ongewijzigd); archief **11.379** ACTIVE / **4.336** onderdelen |
| Amazon ACTIVE productie | **3.600** aanbiedingen / **2.180** onderdelen (ongewijzigd) |
| Productiepagina's NL gecontroleerd | **162** open-checkpointpagina's NL (HTTP 200 + onderdeelnummer): **162/162 PASS**; daarnaast **0** nieuwe aanbiedingen te controleren; **251/251** retentie-snapshot PASS |
| Productiepagina's DE gecontroleerd | **162** open-checkpointpagina's DE (HTTP 200 + onderdeelnummer + geen directe eBay-DE-kooplink + geen badge `Lieferung nach Deutschland bestätigt`): **162/162 PASS**; **251/251** retentie-snapshot PASS |
| Bestaande ACTIVE behouden | **Ja** — add-only import met 0 wijzigingen; archief 11.379 → 11.379 ACTIVE; 0 dubbele composite keys; **251/251** bestaande ACTIVE PASS op productie; geen NL-, DE- of gecombineerd dekkingverlies |
| CI-status | **Groen** — GitHub Actions run `50216932818`, 10/10 jobs geslaagd (6 contract-shards, node-contract-tests, trust-audit, browser-e2e, quality-gate) |
| PR-nummer | **#445** (release-PR scripts/tests/bewijs; squash-merge naar `main`) |
| Productiecommit | **`94dd799d154b519532ed1ae22fd12edd4debd85d`** (PR #445; geverifieerd na Render-deploy om `2026-12-18T03:33:03Z`; nulmeting op `76dcd369be90cf555a39a539d233f9ddf418b404`) |

---

## 3. Productienulmeting

Gemeten om **2026-12-18T03:23Z** via `/api/version`, `/api/database-monitor/buyable-parts.json` en `/api/database-monitor/coverage.json` op productiecommit `76dcd369be90cf555a39a539d233f9ddf418b404`.

| KPI | Historisch na Fase 125 | Productie gemeten vóór Fase 126 | Productie na Fase 126 |
|---|---:|---:|---:|
| Canonieke STIHL-onderdelen | 18.480 | 18.480 | 18.480 |
| Uniek koopbaar gecombineerd | 7.775 | **7.775** | **7.775** |
| Uniek koopbaar NL | 7.631 | **7.631** | **7.631** |
| Uniek koopbaar DE | 3.916 | **3.916** | **3.916** |
| Alleen NL koopbaar | 3.859 | **3.859** | **3.859** |
| Alleen DE koopbaar | 144 | **144** | **144** |
| Beide landen koopbaar | 3.772 | **3.772** | **3.772** |
| Geen van beide landen koopbaar | 10.705 | **10.705** | **10.705** |
| eBay ACTIVE productie (aanbiedingen / onderdelen) | 13.927 / 6.309 | **13.927 / 6.309** | **13.927 / 6.309** |
| Amazon ACTIVE productie (aanbiedingen / onderdelen) | 3.600 / 2.180 | **3.600 / 2.180** | **3.600 / 2.180** |
| Totaal ACTIVE aanbiedingen | 17.527 | **17.527** | **17.527** |
| Archief ACTIVE aanbiedingen / onderdelen | 11.379 / 4.336 | **11.379 / 4.336** | **11.379 / 4.336** |
| eBay Browse-quota resterend | 110 (historisch) | **100** (live gemeten 03:23Z) | **100** (hermeting 03:23Z) |

De historische quota-stand van Fase 125 (110) is niet gebruikt als bewijs voor de huidige teller. De live meting gaf 100 resterend; de reset staat nog op 08:00 UTC.

---

## 4. Quotum, scheduler, gelijktijdige workers en kill-switches

| Controle | Resultaat |
|---|---|
| Browse-limiet / gebruikt / resterend | 5.000 / 4.900 / **100** |
| Volgend resetmoment | `2026-12-18T08:00:00.000Z` (geen bewijs van vernieuwing; teller blijft leidend) |
| HTTP 429 / blocked | **Nee / false** |
| Veiligheidsreserve | **120 calls**; bruikbaar budget `max(0, 100 − 120) = 0` |
| `buy.browse.item.bulk` | 5.000 resterend, **0 gebruikt** (niet gebruikt) |
| Gelijktijdige eBay-workers | **0** actieve/queued runs tijdens meting; laatste `eBay Daily Dispatch Watchdog`-run om 02:40:49Z was completed/success |
| Scheduler | `dual-market-expansion.yml`: crons `30 8 * * *`, `42 11 * * *`, `47 14 * * *`; watchdog draait elke 30 min maar dispatcht alleen na 08:30Z wanneer het quotumvenster nog geen run heeft; `affiliate-growth-109g.yml`: `15 */6 * * *` |
| Kill-switches | Geen actieve kill-switch aangetroffen; `EBAY_ENABLED` staat aan in de eBay-workflows; campagne `5339245312` correct; geen quotumomzeiling |
| Bewuste stop | `QUOTA_BELOW_RESERVE`; 162 checkpoints bewaard voor hervatting; geen nieuwe calls na de blokmeting |

Hervatten mag later alleen wanneer de dan gemeten Browse-quota **boven 120** ligt. De resterende 162 checkpoints staan klaar met ongewijzigde open queries; de bestaande engine kan ze per bestemmingsland hervatten.

---

## 5. Checkpoints en offline hergebruik

### 5.1 Checkpoints

- **Bron:** `output/phase125/live/checkpoint_index_after.json` (162 open na 585 afgeronde live checkpoints).
- **Overgeslagen:** **585** reeds volledige checkpoints in `output/phase125/live/checkpoints`; **0** calls en **0** overlap met de open set.
- **Bewaard:** **162** checkpoints in `output/phase126/checkpoints/*.json` met `status: PENDING_QUOTA`, `complete:false` en blokmetadata (`quota_remaining_at_block: 100`, `safety_reserve_calls: 120`, `usable_search_budget: 0`, `reset: 2026-12-18T08:00:00Z`).
- **Samenstelling:** **162 × P1** (wel NL, niet DE); doelen **162 × `EBAY_NL:DE`** en **162 × `EBAY_DE:DE`**; **324** open queries; alle bestaande per-marketplace-ledgers en geplande queries blijven intact.
- **Index:** `output/phase126/checkpoint_index.json` (`remaining_open_checkpoints: 162`, `checkpoints_resumed_live: 0`, `phase125_completed_checkpoints_skipped: 585`).

### 5.2 Offline bewijs (0 API-calls)

| Bron | Kandidaten | Onderdelen | Uitkomst |
|---|---:|---:|---|
| Opgeslagen NEEDS_EVIDENCE-kandidaten (`data/affiliate/needs_evidence_candidates.json`) | 17 | 6 | 17 REVIEW / NEEDS_EVIDENCE |
| Bestaande itemdetails in `data/affiliate/ebay_evidence_registry.json` die een open onderdeelnummer noemen | 4 | 4 (1 overlap) | 4 REVIEW / NEEDS_EVIDENCE |
| **Totaal** | **21** | **9** | **21 NEEDS_EVIDENCE, 0 ACCEPT, 0 REJECT, 0 calls** |

Per onderdeel:

| Onderdeel | Kandidaten | Marktplaatsen | Ontbrekende bewijzen |
|---|---:|---|---|
| 42827016300 | 1 | EBAY_DE | LISTING_MPN, MODEL_COMPATIBILITY_CORROBORATION, SHIPPING_TO_DE |
| 95230034278 | 1 | EBAY_DE | LISTING_MPN, MODEL_COMPATIBILITY_CORROBORATION, SHIPPING_TO_DE |
| 42821412200 | 4 | EBAY_NL | LISTING_MPN, MODEL_COMPATIBILITY_CORROBORATION, SHIPPING_TO_DE |
| 42410841100 | 9 | EBAY_NL | LISTING_MPN, MODEL_COMPATIBILITY_CORROBORATION, SHIPPING_TO_NL, SHIPPING_TO_DE |
| 42820873002 | 2 | EBAY_NL | LISTING_MPN, MODEL_COMPATIBILITY_CORROBORATION, SHIPPING_TO_DE |
| 11247909901 | 1 | EBAY_NL | LISTING_MPN, MODEL_COMPATIBILITY_CORROBORATION, SHIPPING_TO_DE |
| 11246641100 | 1 | EBAY_NL | LISTING_MPN, MODEL_COMPATIBILITY_CORROBORATION, SHIPPING_TO_NL, SHIPPING_TO_DE |
| 11240211115 | 1 | EBAY_NL | LISTING_MPN, MODEL_COMPATIBILITY_CORROBORATION, SHIPPING_TO_NL, SHIPPING_TO_DE |
| 11246642406 | 1 | EBAY_NL | LISTING_MPN, MODEL_COMPATIBILITY_CORROBORATION, SHIPPING_TO_NL, SHIPPING_TO_DE |

Geen van deze kandidaten levert geldig DE-verzendbewijs. Daarom zijn zij niet afgeschreven (geen REJECT) en niet geactiveerd; zij blijven in de herstelvoorraad. De 828 kandidaten uit de Fase 123-reviewronde en 588 live reviewkandidaten uit Fase 124 zijn niet opnieuw massaal gecontroleerd.

---

## 6. Archief, import en Amazon

### 6.1 eBay-archief en add-only import

- **Archief vóór/na:** 11.379 → **11.379 ACTIVE** (ongewijzigd); **4.336** actieve onderdelen; NL 7.185 / DE 4.194; **0** dubbele composite keys.
- **Bestaande ACTIVE op de 162 open onderdelen:** 190 ACTIVE-aanbiedingen op 90 onderdelen; **0** daarvan heeft DE-leveringsbewijs. Dit is bestaand NL-aanbod en levert geen nieuwe DE-dekking.
- **Import:** `records_selected: 0`, `added: 0`, `updated: 0`, `conflicts: 0`, `rejected_by_gate: 0`, `applied:false`, `no_changes:true`. Geen nieuwe ACTIVE-records, geen updates, geen verwijderingen.
- **Retentie:** alle 251 eerder geïmporteerde ACTIVE-aanbiedingen (38 Fase 123 + 1 Fase 124 offline + 118 Fase 124 live + 94 Fase 125 live) zijn in archief en productie-snapshot bevestigd: **251/251 PASS**. Geen NL-, DE- of gecombineerd dekkingverlies.
- **Nieuwe werkvoorraad:** niet geselecteerd (`selected: 0`) omdat het bruikbare API-budget 0 is. Fase 121–125 blijft uitgesloten (1.400 + 750 = **2.150** onderdelen); de 162 geblokkeerde checkpoints blijven in de Fase 125-voorraad.

### 6.2 Amazon.nl / Amazon.de (bestaande geautoriseerde bron)

- **Nieuwe geautoriseerde productbron:** **niet beschikbaar**. Geen scraping, geen nieuwe bewijsarchitectuur; bestaande Route A/B/C, Two-Gate en marketplace-/verzendvoorwaarden blijven ongewijzigd.
- **Bestaande registeraanbiedingen op de 162 open onderdelen:** 29 aanbiedingen op 20 onderdelen (12 `amazon.de`, 17 `amazon.nl`); daarvan heeft **0** een bevestigde DE-levering (`ships_to_de` / `shipping_status_de` / `shipping_destination_country === DE`). Productie toont voor deze 162 onderdelen uitsluitend NL-levering.
- **Eerder verwerkte owner-release 120a1:** de 2 open onderdelen met een eerder vastgelegde DE-levering (`07811201117` / `B001PH42LA`, `11221903400` / `B007TK1EXQ`) zijn al op 2026-12-16 verwerkt als `ALREADY_ACTIVE` met reden `EXISTING_ACTIVE_OFFER_KEPT`; de bestaande ACTIVE-aanbiedingen zijn niet vervangen en er is geen dubbele ACTIVE-aanbieding gemaakt. Deze bestaande situatie is niet omzeild.
- **Amazon-productie:** **3.600 ACTIVE-aanbiedingen / 2.180 onderdelen**, ongewijzigd; bestaande ACTIVE behouden.

---

## 7. Productiecontrole na Render-deploy

**Productiecommit:** `94dd799d154b519532ed1ae22fd12edd4debd85d`
**`/api/version`:** commit `94dd799d…`, deployed_at `2026-12-18T03:33:03.865Z`
**Snapshot:** `2026-12-18T03:33:13.584Z`
**Bewijs:** `output/phase126/live/production_checks.json`, `output/phase126/live/coverage_after.json`, `output/phase126/live/buyable_after.json`, `output/phase126/live/version_after.json`

| Controle | Resultaat |
|---|---|
| Nieuwe aanbiedingen gecontroleerd (data + HTML) | **0** (geen nieuwe aanbiedingen) |
| Open checkpointpagina's NL gecontroleerd | **162/162 PASS**: HTTP 200 en onderdeelnummer aanwezig |
| Open checkpointpagina's DE gecontroleerd | **162/162 PASS**: HTTP 200, onderdeelnummer aanwezig, **0** directe eBay-DE-kooplinks en **0** onterechte badge `Lieferung nach Deutschland bestätigt` |
| Retentie eerdere ACTIVE | **251/251 PASS** (archief + productie-snapshot, per bevestigd land) |
| Archief-integriteit | 11.379 ACTIVE, 4.336 onderdelen, **0** dubbele composite keys |
| NL-dekking verloren | **Nee** (`no_nl_loss: true`) |
| DE-dekking verloren | **Nee** (`no_de_loss: true`) |
| Gecombineerde dekking verloren | **Nee** (`no_combined_loss: true`) |
| Amazon ongewijzigd | **Ja** — 3.600 aanbiedingen / 2.180 onderdelen |
| Productie-snapshot | 7.775 uniek / NL 7.631 / DE 3.916 / alleen NL 3.859 / alleen DE 144 / beide 3.772 / geen van beide 10.705; eBay 13.927 ACTIVE / 6.309 onderdelen; totaal 17.527 ACTIVE |

---

## 8. Tests en release

- **Fase 126-gericht:** `tests/phase126_dual_market_growth.test.js` — **6/6 geslaagd**: quotumreserve en 0 calls; 162 open checkpoints bewaard en 585 afgeronde overgeslagen; offline bewijs (21 REVIEW/0 ACCEPT) en P0/P1/P2-prioriteit; exacte matching, conflicterende MPN, verkeerd producttype, kits/multipacks en afzonderlijk NL/DE-verzendbewijs; add-only import, retentie, NL/DE-publicatie, badges/zoekfallbacks; Amazon ongewijzigd en dekking zonder dubbele telling.
- **Regressie:** `tests/phase125_dual_market_wave5.test.js` — **7/7 geslaagd**.
- **`npm run test:gate`:** **7/7 geslaagd**.
- **Syntax/schone diff:** `node --check` op beide Phase 126-scripts geslaagd; `git diff --check` schoon.
- **CI:** run `50216932818` — **10/10 jobs groen**.
- **Release:** PR #445 CI groen, squash-merge `94dd799d154b519532ed1ae22fd12edd4debd85d`; Render-deploy bevestigd via `/api/version` om `03:33:03Z`; productie-HTML en -snapshot opnieuw gecontroleerd.
- **Hervatting:** na de daadwerkelijke reset (gepland 08:00 UTC) zijn de 162 checkpoints direct hervatbaar. Hervat alleen wanneer de live gemeten quota boven de reserve van 120 ligt.

---

## 9. Machineleesbare bewijzen en artefacten

- **Hoofdresultaten:** `output/phase126/phase126_results.json`
- **Nulmeting:** `output/phase126/production_before_version.json`, `output/phase126/buyable_before.json`, `output/phase126/coverage_baseline.json`, `output/phase126/coverage_public_before.json`
- **Quotum:** `output/phase126/quota_before.json`, `output/phase126/quota_gate.json`, `output/phase126/quota_after_recheck.json`, `output/phase126/live/quota_before.json`, `output/phase126/live/quota_after.json`
- **Checkpoints:** `output/phase126/checkpoint_index.json`, `output/phase126/checkpoints/*.json` (162 bewaard)
- **Offline hergebruik:** `output/phase126/offline_review.json` (21 kandidaten, 0 ACCEPT, 0 calls)
- **Archief en retentie:** `output/phase126/archive_scan.json`
- **Amazon controle:** `output/phase126/amazon_check.json`
- **Nieuwe werkvoorraad:** `output/phase126/new_workstock_selection.json`
- **Scheduler/kill-switches:** `output/phase126/scheduler_state.json`
- **Live administratie:** `output/phase126/live/acquisition_summary.json` (0 batches, 0 calls), `output/phase126/live/ebay_import_receipt.json` (add-only 0 wijzigingen), `output/phase126/live/coverage_after.json`
- **Productiecontrole:** `output/phase126/live/production_checks.json`, `output/phase126/live/buyable_after.json`, `output/phase126/live/coverage_after_public.json`, `output/phase126/live/version_after.json`
- **Scripts:** `scripts/phase126_preflight_and_offline.mjs`, `scripts/phase126_verify_production.mjs`
- **Test:** `tests/phase126_dual_market_growth.test.js`
- **Eerder bewijs gebruikt:** `output/phase125/live/checkpoint_index_after.json`, `output/phase125/commercial_workstock.json`, `data/affiliate/needs_evidence_candidates.json`, `data/affiliate/ebay_evidence_registry.json`, `data/affiliate/ebay_offers.json`, `data/affiliate/verified_amazon_registry.json`, `output/phase120/release_120a1_apply.json`
