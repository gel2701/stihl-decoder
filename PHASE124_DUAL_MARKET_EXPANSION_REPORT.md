# Fase 124 — Dual-Market Expansion After Quota Reset

**Periode:** 17 december 2026 (UTC)
**Productie:** `https://www.stihldecoder.nl` (Render)
**Productiecommit:** `4152bd35667793ecf48bad69ff4e9558b9728ecf` (PR #437; head vóór squash `520ed2261504f6714b4632be47d68da35394d22e`)
**Repository:** `gel2701/stihl-decoder`
**Status:** afgerond; bestaande Fase 123-werkvoorraad hervat, 0 live Browse-calls wegens quotumreserve, 1 eerste NL- en 1 eerste gecombineerde koopmogelijkheid toegevoegd uit opgeslagen bewijs en live op productie gevalideerd.

## 0. Uitkomst in één alinea

Het actuele eBay Browse-quotum was bij aanvang **70 resterend** (limiet 5.000, gebruikt 4.930, reset `2026-12-17T08:00:00Z`, geen HTTP 429) tegen de bestaande veiligheidsreserve van **120 calls**. Het effectieve zoekbudget was daardoor 0 en er zijn **geen live Browse search-, `getItem`- of `getItems`-calls** uitgevoerd. De bestaande Fase 123-werkvoorraad is hervat: **542 onderdelen** restten (442 P0, 100 P1); de 108 eerder onderzochte onderdelen zijn niet opnieuw onderzocht en de 108 complete Fase 123-checkpoints zijn onaangeroerd gelaten. Voor de 541 resterende onderdelen zijn per onderdeel en per bestemmingsland hervatbare checkpoints (`PENDING_QUOTA`) bewaard. Van de 32 opgeslagen NEEDS_EVIDENCE-kandidaten op resterende werkvoorraadonderdelen is bestaand bewijs offline hergebruikt met de bestaande `EbayHighVolumeEngine` en `EbayEvidenceRegistry` (0 API-calls): **1 ACCEPT** (`11061621110`, `v1|284171045146|0`, eBay.nl) en 31 NEEDS_EVIDENCE. De eerdere 828-reviewronde is niet herhaald. De geaccepteerde aanbieding is add-only geïmporteerd via de bestaande `MeasuredOfferImporter`: **1 nieuwe ACTIVE eBay.nl-aanbieding**, archief 11.166 → 11.167 ACTIVE, 0 updates. Na deploy is de nieuwe kooplink op productie gecontroleerd: **NL 1/1 PASS en DE 1/1 PASS** (NL-only aanbieding niet als directe DE-kooplink), **38/38 retentiechecks PASS**, NL 7.604 → **7.605**, DE **3.772** ongewijzigd, gecombineerd 7.617 → **7.618**, Amazon ongewijzigd **3.600 ACTIVE / 2.180 onderdelen**.

## 1. Verplichte meetpunten

| Meetpunt | Resultaat |
|---|---|
| Actuele quota vóór/na | **70 → 70** resterend (limiet 5.000, gebruikt 4.930, reset `2026-12-17T08:00:00Z`, 0 HTTP 429, niet geblokkeerd). Gemeten om 03:49:27Z en 03:55:17Z via read-only eBay Analytics `rate_limit` (0 Browse-verbruik). Veiligheidsreserve 120 → effectief zoekbudget **0**. Bulk-quotum 5.000 ongebruikt (levert alleen levering/GTIN/affiliate zonder productidentiteit en heeft vaste NL-context) |
| Resterende Fase 123-onderdelen | **542** bij aanvang (442 P0, 100 P1; 17 eerdere `DEFERRED_QUOTA` herkenbaar); na offline herstel **541** (441 P0, 100 P1) |
| Nieuwe onderdelen verwerkt | **0 live** (0 batches); **1** bestaand werkvoorraadonderdeel hersteld uit opgeslagen bewijs zonder API-calls. Geen nieuwe algemene werkvoorraad aangemaakt |
| Nog niet verwerkte onderdelen | **541** (441 P0, 100 P1), met 541 hervatbare per-onderdeel/per-bestemming checkpoints |
| API-calls gebruikt | **0** Browse search-/`getItem`-/`getItems`-calls; alleen read-only quotummetingen (0 calls verbruikt) |
| Calls per onderdeel | **0,00** (0 live calls / 0 live onderzochte onderdelen; 32 opgeslagen kandidaten op 31 onderdelen offline geëvalueerd met 0 calls) |
| REVIEW-kandidaten gericht hersteld | **1** (uit 32 opgeslagen kandidaten op resterende werkvoorraadonderdelen, via hergebruik van bestaand bewijs; 0 van de 828 eerdere REVIEW-kandidaten opnieuw aangeroepen) |
| NEEDS_EVIDENCE → ACCEPT | **1** (`11061621110`, `v1|284171045146|0`, `EXACT_PART_NUMBER_WITH_CORROBORATION`, NL-levering bevestigd, DE-levering onbekend) |
| Nieuwe ACTIVE eBay.nl | **1** (archief 7.116 → 7.117) |
| Nieuwe ACTIVE eBay.de | **0** (archief 4.050 ongewijzigd) |
| Nieuwe eerste NL-koopmogelijkheden | **1** (`11061621110`) |
| Nieuwe eerste DE-koopmogelijkheden | **0** |
| Nieuwe eerste gecombineerde koopmogelijkheden | **1** (`11061621110`; eenmaal geteld) |
| Bestaande ACTIVE met extra landdekking | **0** |
| Alleen NL koopbaar | **3.846** (was 3.845) |
| Alleen DE koopbaar | **13** (was 13) |
| Beide landen koopbaar | **3.759** (was 3.759) |
| Geen van beide landen koopbaar | **10.862** (was 10.863) |
| Unieke koopbare onderdelen NL | **7.605** (was 7.604; +1) |
| Unieke koopbare onderdelen DE | **3.772** (was 3.772; 0) |
| Unieke koopbare onderdelen gecombineerd | **7.618** (was 7.617; +1) |
| eBay ACTIVE totaal | **13.735** productiesnapshot (was 13.734; +1) / 6.146 unieke eBay-onderwerpen; archief 11.167 ACTIVE / 4.131 onderdelen |
| Amazon ACTIVE totaal | **3.600** offers / 2.180 unieke onderdelen; ongewijzigd, geen nieuwe geautoriseerde bron |
| Productiepagina's NL gecontroleerd | **1** nieuwe aanbieding: `/onderdeelnummer/11061621110/` HTTP 200, juist onderdeelnummer, item `284171045146`, campagne `5339245312`, directe kooplink en badge “Verzending NL bevestigd” → **1/1 PASS**; daarnaast **38/38** retentiecontroles bestaande Fase 123-aanbiedingen PASS |
| Productiepagina's DE gecontroleerd | **1** nieuwe aanbieding: `/de/ersatzteil/11061621110/` HTTP 200; NL-only aanbieding **niet** als directe DE-kooplink en geen DE-badge → **1/1 PASS**; daarnaast **38/38** retentiecontroles PASS |
| Bestaande ACTIVE behouden | **Ja**: add-only 1 toegevoegd / 0 bijgewerkt; 38/38 Fase 123-retentiechecks PASS; geen NL-, DE- of gecombineerd dekkingverlies; Amazon 3.600 / 2.180 ongewijzigd |
| CI-status | **Groen**: PR #437 10/10 checks (quality-gate, node-contract-tests, 6/6 shards, trust-audit, browser-e2e), CI-run `49971746415` |
| PR-nummer | **#437** (functionele wijziging, import, tests en resultatenbasis); dit rapport en de definitieve resultaten worden in de aansluitende docs-PR gemerged |
| Productiecommit | `4152bd35667793ecf48bad69ff4e9558b9728ecf` (Render `deployed_at` 2026-12-17T04:03:34.727Z) |

Toelichting quota: de geplande reset van 17 december 2026 08:00 UTC was op het meetmoment (03:49Z/03:55Z) nog niet verstreken. De meting is niet als bewijs van vernieuwing aangenomen: 70 resterend is lager dan de bestaande reserve van 120, dus `NO_LIVE_SEARCH_QUOTA_BELOW_RESERVE` met 0 live calls. De 5.000 bulk-calls zijn niet gebruikt omdat bulk geen productidentiteitsbewijs levert en de vaste NL-context geen afzonderlijk DE-verzendbewijs geeft.

## 2. Nulmeting, eindmeting en productiecontrole

| Moment | Amazon ACTIVE | eBay ACTIVE | Unieke koopbare NL | Unieke koopbare DE | Gecombineerd | Alleen NL | Alleen DE | Beide | Geen van beide |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Voor (productiecommit `871d6a09e3be5d4de9acbc9faab9bc4ad9b1627a`) | 3.600 | 13.734 | 7.604 | 3.772 | 7.617 | 3.845 | 13 | 3.759 | 10.863 |
| Na deploy `4152bd35` | **3.600** | **13.735** | **7.605** | **3.772** | **7.618** | **3.846** | **13** | **3.759** | **10.862** |

- Productie `/api/version` bevestigd op `4152bd35667793ecf48bad69ff4e9558b9728ecf`, branch `main`, database persistent en verbonden.
- Buyable-snapshot na deploy: 13.735 eBay ACTIVE / 6.146 onderdelen, Amazon 3.600 / 2.180, totaal 17.335 ACTIVE-aanbiedingen.
- Productiecontrole uitgevoerd met `scripts/phase124_verify_production.mjs`; volledige resultaten in `output/phase124/production_checks.json`.
- De nieuwe aanbieding is zichtbaar op de NL-pagina met `campid=5339245312` en bevestigde NL-levering. Op de DE-pagina is de NL-only aanbieding niet als directe kooplink of DE-badge verschenen. De 38 bestaande Fase 123-aanbiedingen zijn na deploy allemaal behouden.

### 2.1 Live paginacontrole na deploy

| Controle | HTTP | Resultaat |
|---|---:|---|
| `/onderdeelnummer/11061621110/` | 200 | Onderdeelnummer aanwezig, item-ID `284171045146` zichtbaar, campagne `5339245312`, directe kooplink, NL-badge alleen bij bevestigd NL-bewijs → **PASS** |
| `/de/ersatzteil/11061621110/` | 200 | Onderdeelnummer aanwezig; NL-only aanbieding niet zichtbaar als directe DE-kooplink; geen DE-badge; geen `ebay.de`-kooplink → **PASS** |
| Retentie 38 bestaande Fase 123-aanbiedingen | 200 | 38/38 PASS; NL-, DE- en gecombineerde dekking niet gedaald |
| Buyable-snapshot / coverage | 200 | NL 7.605, DE 3.772, gecombineerd 7.618; alleen NL 3.846, alleen DE 13, beide 3.759, geen van beide 10.862 |
| Amazon-snapshot | 200 | 3.600 offers / 2.180 onderdelen; ongewijzigd |

## 3. Werkvoorraad, checkpoints en REVIEW-behandeling

- Hergebruikt: `output/phase123/commercial_workstock.json` (650 geselecteerde onderdelen) en `output/phase123/checkpoints/` (108 complete checkpoints, ongewijzigd). Geen nieuwe werkvoorraad en geen nieuwe engine of prioriteringsarchitectuur gebouwd.
- 108 eerder onderzochte onderdelen zijn overgeslagen; 542 resterende onderdelen zijn live opnieuw tegen de productiedekking geclassificeerd: 442 P0 (in geen van beide landen koopbaar) en 100 P1 (wel NL, niet DE). De 17 eerdere `DEFERRED_QUOTA`-onderdelen blijven herkenbaar in de administratie.
- Voor 541 onderdelen zijn per-onderdeel/per-bestemming checkpoints weggeschreven naar `output/phase124/checkpoints/`: P0-onderdelen hebben 4 doelen (`EBAY_NL:NL`, `EBAY_NL:DE`, `EBAY_DE:NL`, `EBAY_DE:DE`), P1-onderdelen 2 DE-doelen (`EBAY_NL:DE`, `EBAY_DE:DE`). Alle staan op `status: PENDING_QUOTA`, `complete: false`, `api_calls: 0` met open queryplanning. De herstelde onderdeel `11061621110` is niet opnieuw in de wachtrij gezet en is als `OFFLINE_RECOVERY_ACCEPT` / `ACCEPT_RECOVERED` in de werkvoorraadadministratie vastgelegd.
- 32 opgeslagen kandidaten op 31 resterende werkvoorraadonderdelen zijn offline geëvalueerd met bestaand bewijs en de bestaande engine/registry: **1 ACCEPT**, **31 NEEDS_EVIDENCE**. Redenen voor de 31 blijvende NEEDS_EVIDENCE: 31 × productidentiteit/MPN ontbreekt, 31 × DE-verzendbewijs ontbreekt (32 vóór ACCEPT-classificatie), 0 × tegenstrijdig bewijs. De exacte blokkadereden en `evidence_gaps` staan per kandidaat in `output/phase124/phase124_results.json`.
- De 828 eerdere REVIEW-kandidaten zijn uitsluitend gegroepeerd op bestaande gegevens (0 nieuwe calls, geen herhaling van de massale reviewronde): 821 × productidentiteit/MPN ontbreekt, 775 × DE-verzendbewijs ontbreekt, 7 × NL-verzendbewijs ontbreekt, 7 × tegenstrijdig bewijs. De 109 batch-REVIEW-kandidaten zijn eveneens gegroepeerd (allen productidentiteit/MPN ontbreekt, 91 × NL-verzendbewijs ontbreekt).
- Geen live batches uitgevoerd: het resterende quotum was lager dan de reserve. Hervatting kan na de reset van `2026-12-17T08:00:00Z` met een nieuwe live quotummeting en de 541 bewaarde checkpoints (441 P0 + 100 P1).

## 4. Offline herstel en add-only import

| Veld | Waarde |
|---|---|
| Onderdeel | `11061621110` (P0, commerciële rang 490) |
| Marketplace / item-ID | `EBAY_NL` / `v1|284171045146|0` |
| Titel | Big Clutch Washer Gasket For Stihl 070 090 Chainsaw OEM 1106 162 1110 Wagners |
| Productidentiteit | `EXACT_PART_NUMBER_WITH_CORROBORATION`; aspect `Compatible Model=stihl 070`; merk Farmertec; verkoper `wagners_chainsaw` |
| Productidentiteitsbewijs | `PROVEN`, zonder tegenstrijdige onderdeelnummers |
| NL-verzending | `SHIPS_TO_NL_CONFIRMED`; `ships_to_nl: true`; bevestigd NL-leveringsbewijs met bron `BROWSE_DELIVERY_COUNTRY_FILTER` (deliveryCountry NL, bevestigd 2026-12-12T23:55:28Z) en `ITEM_SHIPPING_OPTIONS` (gecontroleerd 2026-12-17T03:49:28Z) |
| DE-verzending | `SHIPPING_UNKNOWN`; `ships_to_de: false`; `shipping_evidence_de.confirmed: false`; geen DE-leveringsbewijs, geen `affiliate_url_de` |
| Affiliate | Campagne `5339245312`; eBay.nl-link met `mkrid=1346-53482-19255-0` |
| Import | `MeasuredOfferImporter` add-only: 1 toegevoegd, 0 bijgewerkt, 0 duplicaten; archief 11.166 → 11.167 ACTIVE (NL 7.116 → 7.117, DE 4.050 ongewijzigd) |
| Eerste koopmogelijkheden | 1 eerste NL, 0 eerste DE, 1 eerste gecombineerd (onderdeel telt eenmaal) |

- `EbayOfferStore.mergeEbayOfferRecord` beschermt bevestigde `shipping_status` (`SHIPS_TO_NL_CONFIRMED`) en `shipping_status_de` (`SHIPS_TO_DE_CONFIRMED`) tegen downgrade door `null` of een onbewezen status. Bestaand bevestigd landbewijs wordt niet overschreven.
- Marktpublicatie blijft fail-closed: NL-only aanbiedingen verschijnen nooit als directe DE-kooplink, DE-only aanbiedingen nooit als directe NL-kooplink, zoekfallbacks zijn geen bevestigde directe koopmogelijkheid en marktbadges vereisen bevestigd bewijs voor dat land.

## 5. Tests, release en productie

- `tests/phase124_dual_market_expansion.test.js`: **7/7 groen** (quotumreserve en checkpoints, hervatten bestaande werkvoorraad zonder heronderzoek, offline bewijshergebruik met afzonderlijke NL/DE-beslissingen, add-only import en behoud bestaande ACTIVE, eerste koopmogelijkheden zonder dubbele telling, NL-only publicatie/badge/merge-bescherming, Amazon ongewijzigd en productiecontrole).
- Gerichte regressietests: Phase 123 **9/9**, Phase 122 **9/9**, Phase 85 merge **5/5**; `npm run test:gate`: **7/7** groen; `node --check` op de gewijzigde scripts groen.
- PR **#437** (head `520ed2261504f6714b4632be47d68da35394d22e`) had **10/10 groene checks** en is squash-merged als `4152bd35667793ecf48bad69ff4e9558b9728ecf`.
- Render-deploy bevestigd via `/api/version` om 04:03:34Z; productiecontroles 1/1 nieuwe aanbieding PASS, retentie 38/38 PASS, dekking NL 7.605 / DE 3.772 / gecombineerd 7.618.
- Geen nieuwe infrastructuur, geen nieuwe engine, geen nieuwe algemene werkvoorraad; bestaande registry, archief, campagnes, Amazon Route A/B/C en Two-Gate, kill-switches en productiepublicatiecontroles zijn behouden.

## 6. Machineleesbare resultaten en checkpoints

- **`output/phase124/phase124_results.json`** — verplichte machineleesbare resultaten per kandidaat met `part_number`, `marketplace`, `item_id`, `product_identity_proof`, `shipping_nl_decision`, `shipping_de_decision`, `shipping_nl_evidence`, `shipping_de_evidence`, `ships_to_nl`, `ships_to_de`, `active_status`, `first_nl_buy_opportunity`, `first_de_buy_opportunity`, `first_combined_buy_opportunity`, `production_check` en `commercial_priority`. Bevat daarnaast de samenvatting, werkvoorraad, reviewgroepering, checkpoints en importbewijs. `coverage_after_source` is `production_snapshot`; `amazon_unchanged` is `true`.
- `output/phase124/production_checks.json`, `output/phase124/coverage_after.json`, `output/phase124/buyable_after.json`, `output/phase124/version_after.json` — productiecontrole na deploy, dekking en versiebewijs.
- `output/phase124/quota_before.json`, `output/phase124/quota_after.json`, `output/phase124/quota_gate.json` — quotummetingen (70 → 70), reserve 120, besluit `NO_LIVE_SEARCH_QUOTA_BELOW_RESERVE`.
- `output/phase124/workstock_resume.json`, `output/phase124/review_reevaluation.json`, `output/phase124/offline_recovery.json`, `output/phase124/ebay_import_receipt.json`, `output/phase124/run_store.json` — werkvoorraadadministratie, reviewgroepering, offline herstel, add-only import en hervatbare run-state.
- `output/phase124/checkpoint_index.json` en `output/phase124/checkpoints/` — 541 per-onderdeel/per-bestemming checkpoints (`PENDING_QUOTA`) plus verwijzing naar de 108 onaangeroerde complete Fase 123-checkpoints en het herstelde onderdeel.
- `data/affiliate/ebay_offers.json` — 1 nieuw ACTIVE record (`11061621110` / `v1|284171045146|0`, campagne `5339245312`, `ships_to_nl: true`, `ships_to_de: false`, `affiliate_url_de: null`).
