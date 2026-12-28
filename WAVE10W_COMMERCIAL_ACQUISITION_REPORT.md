# Wave 10W — eBay Matching Recovery & Multi-Provider Growth Report

**Datum:** 2026-12-28
**Beleid:** Amazon Local Delivery First (`LOCAL_MARKETPLACE_DEFAULT`), nationale marketplace = standaard leveringsmarkt, grensoverschrijdend alleen met apart bewijs, Compatibility First / Activation First, exacte onderdeelnummerreferentie (Route B), geen universele MPN/GTIN/ASIN-eis, `REJECTED` alleen bij bewezen fouten, bestaande correcte ACTIVE-aanbiedingen behouden, maximaal 15 kandidaten per eigenaarrelease, geen collectieve/part-level schorsing
**PR:** #568 (head `3ea9b51bde130749bcae9f01122b7714bd0a52f4`, CI 10/10 groen run `52372501163`, squash `9261f2ad5f97c3fff650c9ab45eff803ffe3ddbb`, productie live `2026-12-28T20:01:21.781Z`)
**Productie vóór publicatie (28-12 19:15Z):** `23.970` ACTIVE (`15.684` eBay / `8.286` Amazon; overlay `4.840`, registry `3.579`), `8.498` unieke koopbare onderdelen (`NL 7.746` / `DE 5.093` / beide `4.341`), zero-buy `9.982`, gat tot 50% `742`
**Productie na deploy (28-12 20:01:44Z):** `24.083` ACTIVE (`15.797` eBay / `8.286` Amazon; overlay `4.840`, registry `3.579`), `8.513` unieke koopbare onderdelen (`NL 7.753` / `DE 5.256` / beide `4.496` / alleen-NL `3.257` / alleen-DE `760`), zero-buy `9.967`, coverage `8.513/18.480` (`46,07%`), gat tot 50% `727`

---

## 1. Samenvatting

- **Werkelijk nieuwe unieke koopbare onderdelen: 15** (6 uit de herstelde dagrun-publicatie + 9 uit Wave 10W-acquisitie/import), na deploy gemeten: **8.498 → 8.513** (+15), NL **7.746 → 7.753** (+7), DE **5.093 → 5.256** (+163), beide markten **4.341 → 4.496** (+155), alleen-NL `3.405 → 3.257` (-148), alleen-DE `752 → 760` (+8), zero-buy `9.982 → 9.967`, coverage `45,98% → 46,07%`, gat tot 50% `742 → 727`.
- **Aanbiedingen:** 97 ACTIVE uit de 28-12-dagrun + 19 ACTIVE uit Wave 10W-import = **+116 ACTIVE-rijen** in het eBay-archief (`13.230 → 13.346`). Productie toont **+113** zichtbare ACTIVE-aanbiedingen (`23.970 → 24.083`; eBay `15.684 → 15.797`, Amazon `8.286` ongewijzigd): 3 nieuwe DE-rijen (`11381402508`, `96400031972`, `11291201606`) hebben dezelfde `item_id|part_number` als een bestaande respectievelijk NL-rij en worden in de productieruntime als één combinatie geteld. **0** bestaande ACTIVE-aanbiedingen verwijderd.
- **Wave 10W-import:** 19 gemeten aanbiedingen, 19 `READY_TO_ACTIVATE`, 19 toegevoegd, 0 conflicts, 0 gate-afwijzingen, 0 updates; **9 unieke nieuwe productieonderdelen**: `11231903400`, `11256643201`, `11281226703`, `11291201606`, `11291209701`, `11441214700`, `42037006306`, `42216644200`, `52034350805`.
- **Offline herstel zonder nieuw quotum:** 2.761 checkpoints / 1.948 kandidaten geanalyseerd; 7 aanbiedingen over 6 nieuwe unieke onderdelen hersteld uit eerdere `REVIEW`/`reject`-checkpoints. Wave 10V had 0 actieve kandidaten op 97 checkpoints; de forensie vond 4 onterecht geblokkeerde officiële kits, 6 supersessiegevallen, 29 technische bronfouten en 46 kandidaten met ontbrekende compatibiliteitsinformatie.
- **Matchingfixes:** alleen aantoonbare gaten hersteld (officiële catalogus-kits/sets, USG/HOS-modelnummers, supersessierichting, meertalige multipackguard); geen versoepeling van bestaande gates.
- **Beperkte live acquisitie:** 162 calls (152 search + 10 `get_item`) op 18 doelen in vier bewezen/verkennende strategieën; kit-recovery, supersessie en arm B leverden nieuwe kandidaten, arm A niet. Alleen de bewezen strategieën zijn beperkt toegepast; geen opschaling van onbewezen armen en geen herhaling van honderden identieke queries. Quotum blijft `5.000/400/1.400`; remaining `3.040 → 2.890` (reset `2026-12-29T08:00Z`).
- **Amazon:** queue-audit toont 188 `READY_FOR_ACTIVATION` die volgens de bestaande engine allemaal `ENGINE_ALREADY_ACTIVE` zijn (verouderde status); 200 NEEDS_EVIDENCE + 200 DISCOVERED herbeoordeeld: **0** nieuwe unieke READY. Geen policywijziging; Local Delivery First, Compatibility First en Activation First ongewijzigd.
- **Nieuwe affiliatepartners:** officieel STIHL-affiliateprogramma en ManoMano DE staan in de centrale `SupplierFeedAdapter` als `NEEDS_AUTHORIZATION` / `PENDING_OWNER_PROGRAM_DATA`, zonder feed-URL, trackingtemplate of activatie. Geen fictieve links; geen nieuwe infrastructuur.

---

## 2. Forensische controle van de 97 Wave 10V-checkpoints

Analyse van alle 97 checkpoints en opgeslagen kandidaten zonder nieuwe API-calls (`scripts/wave10w_ebay_forensics.mjs`, bewijs `output/wave10w/ebay/forensics.json`):

| Uitkomst | Aantal |
|---|---:|
| `NO_LISTING_FOUND` | 47 |
| `REVIEW` | 24 |
| `REJECT` | 26 |
| **Totaal onderzochte onderdelen** | **97** |

Kandidaten: **46** in `REVIEW`, **235** afgewezen; **0** actieve kandidaten.

| Oorzaakcategorie | Aantal |
|---|---:|
| Geen zoekresultaten | 47 |
| Resultaten met exact onderdeelnummer | 52 |
| Bewezen verkeerde matches | 231 |
| Ontbrekende compatibiliteitsinformatie | 46 |
| Ontbrekend verzendbewijs | 7 |
| Onjuiste producttypeclassificatie | 0 |
| Onterecht geblokkeerde officiële kits/multipacks | 4 |
| Supersessies en vervangingsnummers | 6 |
| Technische bronfouten | 29 |

Procedurevergelijking (`procedure_comparison`): eerdere succesvolle fasen gaven metadata mee (catalogusfitment, officiële handleiding, bewezen replacements, cataloguscategorie), terwijl Wave 10V die niet doorgaf (`false`), met slechts één geformatteerde query per onderdeel en maximaal 2 enrichments. Phase 134 haalde 205 `ACCEPT` op 812 afgeronde checkpoints; Wave 10V haalde 0 actieve aanbiedingen op 97. De 4 onterecht geblokkeerde officiële kits en de supersessies waren de aantoonbare matchinggaten; de overige afwijzingen blijven terecht (verkeerde match, verkeerd producttype of ontbrekend bewijs).

---

## 3. Herstel van bewezen matchingregressies

- **Officiële catalogus-kits en -sets** (`src/affiliate/OfferEvidenceMatcher.js`): `isOfficialPackListing` accepteert officiële catalogus-kits/sets; alleen extra-component-bundels (met extra onderdelen) blijven geweigerd via `EXTRA_COMPONENT_BUNDLE_PATTERN`.
- **USG/HOS en kale modelnummers:** `modelFamilyKeys`/`extractModelTokens` ondersteunen `USG`/`HOS`; `corroborateProductIdentity` matcht kale modelnummers uit catalogusfitments en families, terwijl maatregelen zoals `460 mm` expliciet worden uitgesloten.
- **Supersessies:** alleen in de bewezen richting oud → opvolger (`SUPERSEDED_BY`), nooit omgekeerd (`REPLACES`). `verifiedReplacements` worden doorgegeven in `EbayPlannedSearch` en tellen in `EbayHighVolumeEngine` als expliciete referentie bij `VERIFIED_REPLACEMENT` in plaats van `PART_NUMBER_MISMATCH`.
- **Multipackguard:** expliciete aantallen in titel of aspecten (`2pcs`, `2 Stück`, `2 pièces`, `Quantité par paquet=2`, `Number in Pack=2`, enz.) geven `BUNDLE_OR_KIT`, tenzij sprake is van een officiële kit/pack.
- **Geen versoepeling:** bestaande productidentiteit, compatibiliteit, verzendbewijs, Two-Gate en trackingregels blijven leidend.

Regressietests: `tests/wave8g_product_identity.test.js`, `tests/handleidingen5_maintenance_commerce.test.js` en `tests/wave10w_matching_recovery.test.js` zijn groen; `npm run test:gate` 7/7 groen.

---

## 4. Offline herbeoordeling en herstel

Zonder nieuw eBay-quotum zijn bestaande checkpoints en registry-details opnieuw door de herstelde matcher beoordeeld (`output/wave10w/ebay/offline_recovery.json`, `run_store_offline_recovery.json`):

- **2.761** checkpoints en **1.948** kandidaten gescand; **7** aanbiedingen geaccepteerd over **6** nieuwe unieke onderdelen: `11231903400`, `11281226703`, `11291209701`, `11441214700`, `42216644200`, `52034350805`.
- 6 aanbiedingen kwamen uit eerdere `REVIEW`- of `reject`-besluiten; 10 identiteitskandidaten werden ontgrendeld maar bleven `NEEDS_EVIDENCE`; 6 kit-/bundlekandidaten bleven `NEEDS_EVIDENCE`; 1 supersessie-aanbieding hersteld.
- `11291209701` werd later ook via de live kit-recovery gevonden; de dubbele aanbiedingen zijn bij import gededupliceerd (2 duplicaten uitgesloten).

---

## 5. Herstel van de 28-12-dagrun-publicatie

De autonome dagrun van 28-12 (run `52273897638`) had 97 ACTIVE-aanbiedingen over 97 onderdelen opgeleverd, maar de publicatiebranch `origin/automation/dual-market-65` strandde op CI door de meegecommitte `COMMERCIAL_SEARCH_QUEUES.json` en `DUAL_MARKET_REPORT.json`. Die twee bestanden zijn **niet** overgenomen. Wel overgenomen uit de branch:

- `data/affiliate/ebay_offers.json`: +97 ACTIVE-aanbiedingen (6 nieuwe unieke onderdelen: `52037507000`, `52037507005`, `52037570901`, `48504405101`, `52027507000`, `11291820901`; alle Duitse levering, 0 nieuwe NL-levering).
- `data/affiliate/ebay_daily_run_ledger.json` en `output/dual-market/EBAY_DAILY_RUN_OUTCOME.json`: record 28-12 na publicatie bijgewerkt naar `outcome: COMMERCIAL_RUN_COMPLETED`, `publication_status: PUBLISHED`, `reason: PUBLISHED`, `branch: main`, `pr_number: "568"`; `live_api_calls: 1390`, `active_offers_before: 13230`, `active_offers_after: 13327`, `new_active_offers: 97`, `first_de_buyable_parts_added: 160`, `first_any_buyable_parts_added: 6`, `first_nl_buyable_parts_added: 0`.
- `output/dual-market/coverage.json` en `DAILY_COMMERCIAL_REPORT.md` overgenomen; `output/wave10w/ebay/dayrun_recovery.json` bevat de 97 onderdelen.

---

## 6. Beperkte live acquisitie (alleen bewezen strategieën)

Live run `scripts/wave10w_ebay_acquisition.mjs` (`output/wave10w/ebay/acquisition.json`): 18 geplande/verwerkte onderdelen, **162 calls** (152 search + 10 `get_item`), quotum `3.040 → 2.890` remaining (limiet 5.000, reserve 400, batch 1.400, reset 29-12 08:00Z). Geen dubbele dagrun-batch; voorwaarden ongewijzigd.

| Strategie | Onderdelen | Calls | Ruwe ACTIVE-aanbiedingen | Nieuwe unieke onderdelen |
|---|---:|---:|---:|---:|
| Kit-recovery | 2 | 12 | 2 | 1 (`11291209701`, ook offline hersteld) |
| Supersessie (richting oud → opvolger) | 5 | 43 | 12 | 2 (`11291201606`, `42037006306`) |
| Arm A (verkennend) | 6 | 25 | 0 | 0 |
| Arm B (verkennend) | 5 | 82 | 1 | 1 (`11256643201`) |
| **Totaal** | **18** | **162** | **15** | **4 live nieuw (5 ruw)** |

De ruwe telling bevat 12 supersessie-aanbiedingen over 3 onderdelen, waarvan 11 na richtingscontrole geldig zijn; de omgekeerde aanbieding `42037006310` (oude offer voor het nieuwe deel) is als `REVERSE_SUPERSESSION_NOT_REPLACEMENT` uitgesloten. Daarmee blijven 4 nieuwe unieke live-onderdelen over (15 ruwe aanbiedingen → 14 geldige aanbiedingen, waarvan 2 kit-duplicaten met de offline recovery worden samengevoegd). Arm A leverde 0 op en is niet opgeschaald; arm B leverde 1 onderdeel op en is beperkt gebleven; kit-recovery en supersessie zijn de bewezen strategieën.

---

## 7. Wave 10W-import

Add-only import met productie-eerst-controle (`scripts/wave10w_import_ebay.mjs`, receipt `output/wave10w/ebay/ebay_import_receipt.json`):

- **19 gemeten** aanbiedingen → **19 `READY_TO_ACTIVATE`** → **19 toegevoegd**, 0 needs/rejected, 0 conflicts, 0 updates; `verified: true`.
- Archief ACTIVE: `13.327 → 13.346`; NL-archief `7.429 → 7.443`, DE-archief `5.898 → 5.903`.
- **9 unieke nieuwe productieonderdelen**: `11231903400`, `11256643201`, `11281226703`, `11291201606`, `11291209701`, `11441214700`, `42037006306`, `42216644200`, `52034350805`.
- Samenstelling: 7 offline herstel + 11 geldige supersessie-aanbiedingen + 1 arm B = 19; kit-duplicaten (2) en omgekeerde supersessie (1) uitgesloten.

Gecombineerd met de dagrun: **15 nieuwe unieke onderdelen** en **+116 ACTIVE-archiefrijen**; na deploy gemeten als **+15 unieke koopbare onderdelen** en **+113 zichtbare ACTIVE-aanbiedingen** (`24.083` totaal; eBay `15.797`). Vóór merge waren exact deze 15 onderdelen de enige nieuwe niet-koopbare onderdelen in het archief ten opzichte van de productiesnapshot van 19:15Z.

---

## 8. Amazon-restvoorraad en beleid

Read-only queue-audit (`output/wave10w/amazon/audit.json`, snapshot `intern_now.json`):

- Wachtrij totaal **9.085**: ACTIVE `4.850`, READY_FOR_ACTIVATION `188`, NEEDS_EVIDENCE `685`, DISCOVERED `3.147`, ALREADY_ACTIVE `198`, REJECTED `17`; dagquotum 200 verwerkt, 0 nieuwe ACTIVE vandaag.
- **188 READY-rijen:** alle 188 geven bij herevaluatie met de bestaande engine `ENGINE_ALREADY_ACTIVE` (bestaande ACTIVE-aanbieding behouden); verouderde queue-status, 0 nieuwe koopbare onderdelen.
- **Steekproef 200 NEEDS_EVIDENCE + 200 DISCOVERED:** 0 nieuwe unieke READY-kandidaten; de 4 als READY gevonden rijen in de DISCOVERED-steekproef waren al direct koopbaar. Het queue-endpoint levert maximaal 200 rijen per status.
- **Geen nieuwe bronnen/activatie:** Creators API `MISSING_ENV`, sitestripe `SITESTRIPE_BATCH_NOT_CONFIGURED`, amazon.nl/de captcha, kennisbank `ACCESS_UNAVAILABLE`. Beleid Local Delivery First/LOCAL_MARKETPLACE_DEFAULT, Compatibility First, Activation First, exacte onderdeelnummerreferentie en `REJECTED` alleen bij bewezen fouten blijft ongewijzigd; 0 bestaande ACTIVE verwijderd.

---

## 9. Nieuwe affiliatepartners (voorbereiding)

- **Officieel STIHL-affiliateprogramma** en **ManoMano DE** zijn toegevoegd aan `SUPPLIER_PROGRAMS` in `src/affiliate/SupplierFeedAdapter.js` als `stihl_official_affiliate_pending` en `manomano_de_pending`, met status `NEEDS_AUTHORIZATION`, `application_status: PENDING_OWNER_PROGRAM_DATA`, `authorized: false`, `active: false`, `feed_url: null`, `deeplink_allowed: null` en ontbrekende autorisaties (`APPROVAL_CONFIRMATION`, `AUTHORIZED_TRACKING_TEMPLATE`, `AUTHORIZED_PRODUCT_FEED_URL`, toegestane markten/productscopes).
- Capabilities toegevoegd voor `stihl_official_affiliate` en `manomano_de` met de bestaande `SupplierFeedAdapter (generic CSV/XML)` en `EXISTING_TWO_GATE_AND_EVIDENCE_RULES`; geen aparte infrastructuur en geen tweede affiliate-engine.
- **Geen fictieve links, geen activatie zonder programmatoegang.** Zodra goedkeuring, feed en trackingtemplate beschikbaar zijn: via de bestaande adapter/registry/overlay integreren en specifiek onderdelen, onderhoudsproducten, accessoires, gereedschappen en machines onderzoeken op OEM-onderdeelnummers, levering NL/DE en marge. Tot die tijd blijven beide adapters gesloten; `tests/wave10w_matching_recovery.test.js` controleert dat.

---

## 10. Autonomie, quotum en coördinatie

- Bestaande eBay-dagruns en quotumvoorwaarden (`5.000` limiet, `400` reserve, `1.400` batch) zijn behouden; record 28-12 is na publicatie op `PUBLISHED` gezet zonder nieuwe batch.
- Live calls zijn afgestemd op de dagrun (geen overlap met de 97 dagrun-doelen; alleen 18 resterende doelen in kit/supersessie/arm A/B). Open werkvoorraad blijft voor de volgende autonome dagrun.
- Geen Codex Review; geen nieuwe dependencies; geen werkboekbestanden van andere taken gecommit.

---

## 11. Tests, CI en productievalidatie

- **Gerichte tests:** `node --test tests/wave8g_product_identity.test.js tests/handleidingen5_maintenance_commerce.test.js tests/wave10w_matching_recovery.test.js tests/phase131a_supplier_adapter.test.js tests/phase133_always_on_growth.test.js tests/wave10l_measured_commercial_scaling.test.js tests/wave10n_priority_commercial_growth.test.js tests/phase76c_high_volume_engine.test.js tests/phase80_2_evidence_recovery.test.js` groen (matchingtests 24/24 in de gewijzigde suites; `test:gate` 7/7).
- **CI PR #568:** 10/10 groen (run `52372501163`: quality-gate, 6 node-contract-shards, browser-e2e, trust-audit, node-contract-tests); squash-merge `9261f2ad5f97c3fff650c9ab45eff803ffe3ddbb`.
- **Productievalidatie (28-12 20:01:44Z):** `/api/version` commit `9261f2ad`, environment `production`, deployed_at `2026-12-28T20:01:21.781Z`, database connected/persistent, schema 4. `/api/database-monitor/buyable-parts.json`: ACTIVE `24.083` (eBay `15.797` / Amazon `8.286`; registry `3.579`, overlay `4.840`), uniek `8.513` (+15), NL `7.753` (+7), DE `5.256` (+163 waarvan 154 bestaande onderdelen eerste DE-dekking), beide `4.496` (+155), alleen-NL `3.257`, alleen-DE `760`, zero-buy `9.967`, coverage `8.513/18.480` = `46,07%`, gat tot 50% `727`; 0 verlies van bestaande koopbare onderdelen, leveringsmarkten of marketplaces. Bewijs: `output/wave10w/prod/production_validation.json`.
