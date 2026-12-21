# Fase 130 — High-Volume Affiliate Expansion & Evidence Recovery

**Datum:** 2026-12-20 (UTC)
**Repository:** `gel2701/stihl-decoder` — `https://www.stihldecoder.nl`
**Startpunt:** `main` `7c917120afa77ba72ea36ffa3868d5373185eff7` (Fase 129, PR #459/#460)
**Productiecommit:** `6a4879c36df20f416550325f28ecbf40d4acd56f` (PR #461, squash-merge; gedeployed 19:29:52Z)
**Rapportage:** deze rapportage, productieverificatie en coördinatiebijwerking staan in de direct volgende docs-PR op `main`.
**Brongegevens:** `output/phase130/**` (baseline, selectie, checkpoints, live resultaten, importbewijs, ledger-reconciliatie, productieverificatie en sitemapmeting).

> Alle cijfers hieronder zijn gemeten uit de productie-API's, de gecommitte archieven en de bewaarde Phase 130-output. Er is geen nieuwe affiliate-engine gebouwd, geen bestaande gate versoepeld en geen echte affiliatelink geopend voor tests.

---

## A. Batchresultaten

| KPI | Vóór | Na | Verschil |
|---|---:|---:|---:|
| ACTIVE totaal | 17.539 | 17.907 | **+368** |
| ACTIVE Amazon | 3.600 | 3.600 | 0 |
| ACTIVE eBay | 13.939 | 14.307 | **+368** |
| Unieke koopbare onderdelen | 7.787 | 8.011 | **+224** |
| NL-dekking (unieke onderdelen) | 7.632 | 7.668 | **+36** |
| DE-dekking (unieke onderdelen) | 3.927 | 4.116 | **+189** |
| GSC-prioriteit zonder kooplink (top 500) | 461 | 319 | **−142** |
| Open NEEDS_EVIDENCE | 1.600 | 1.389 | **−211** |
| Nieuwe indexeerbare pagina's (Wave 7 incremental) | 0 | 543 | **+543** |

**Toelichting bij de tabel**

- **Amazon ongewijzigd:** 3.600 ACTIVE aanbiedingen / 2.180 onderdelen (Amazon.nl 1.638 offers, Amazon.de 1.962 offers). Er is geen officiële Amazon-API-toegang; bestaande registers en archieven zijn hergebruikt zonder nieuwe ASIN's te verzinnen.
- **eBay:** archief 11.391 → 11.759 ACTIVE (eBay.nl +57, eBay.de +311). Productie toont 14.307 eBay-aanbiedingen voor 6.675 onderdelen; gepubliceerde directe eBay-aanbiedingen 13.359 voor 6.255 onderdelen (verschil met archief wordt bepaald door bestaande publicatie-, leverings- en weergavegates).
- **NEEDS_EVIDENCE:** de 42 REVIEW-kandidaten van Fase 129 zijn centraal geregistreerd (30 nieuw, 12 bestonden al; ledger 1.722 → 1.752 items). Daarna zijn 241 ledger-items hersteld (recovered 120 → 361; open 1.630 → 1.389). Ten opzichte van de Fase 129-stand van 1.600 open is het saldo −211: +30 nieuwe kandidaten, −241 hersteld.
- **Indexatie:** Wave 7 bleef binnen de bestaande H1–H7-gates en het cohortplafond van 3.000: 2.457 bestaande entries zijn behouden, 543 nieuwe pagina's toegevoegd (projected totaal 3.843 = 843 pre-Wave7 + 3.000 Wave 7). Van de 543 nieuwe Wave 7-pagina's horen er 56 bij de 224 nieuwe koopbare onderdelen van Fase 130. Van de 224 nieuwe koopbare onderdelen staan er 80 in de NL-sitemap en 72 in de DE-sitemap; 144 nieuwe onderdelen blijven volgens de ongewijzigde gates `noindex, follow`. Geen enkele gate is versoepeld.
- **Overige marktverdeling:** beide markten 3.772 → 3.773 (+1), alleen NL 3.860 → 3.895 (+35), alleen DE 155 → 343 (+188).

---

## B. Acquisitie-efficiëntie

| Meting | Waarde |
|---|---:|
| Live onderzochte unieke onderdelen (voltooid) | **644** (Priority A 426 + Priority D 218) |
| Geselecteerde Priority A / Priority D | 426 / 260 (42 Priority D niet gestart wegens quotumbudget, bewaard als `NOT_RUN`) |
| Aanvullend beoordeelde onderdelen uit centrale ledger | 1.140 onderdelen (1.630 kandidaten) |
| REVIEW-kandidaten uit live checkpoints opnieuw beoordeeld | 183 kandidaten over 68 onderdelen |
| Unieke onderdelen in live + ledger-onderzoek | **1.784** (644 live + 1.140 ledger; geen overlap) |
| Live kandidaatbeslissingen (unieke part/marktplaats/item) | 3.834: 196 ACCEPT, 381 REVIEW, 3.257 REJECT |
| Hergebruikte bewijzen | **730** (158 live + 491 ledger + 81 checkpoint-recovery) |
| Automatisch aangevulde bewijzen | **750** (256 live + 444 ledger + 50 checkpoint-recovery) |
| Nieuwe ACTIVE-aanbiedingen geïmporteerd | **368** |
| Nieuwe unieke koopbare onderdelen | **224** |
| Extra aanbiedingen op bestaande koopbare onderdelen | **144** (op 134 onderdelen) |
| API-calls totaal | **3.783** |
| — eBay Browse-zoekcalls | 2.576 (eBay.nl 1.288 / eBay.de 1.288) |
| — `getItem`-calls | 1.207 (live 256; ledger-recovery 849; checkpoint-recovery 102) |
| Nieuwe ACTIVE-aanbiedingen per 100 API-calls | **9,73** |
| Nieuwe unieke koopbare onderdelen per 100 API-calls | **5,92** |
| Resterende open ledger-kandidaten | 1.389 |
| Resterende live REVIEW-kandidaten | 381 (315 NL bevestigd / 66 NL onbekend / 0 NL uitgesloten) |

**Gemeten zoekopbrengst per doelcombinatie (644 live onderdelen):**

| Doel | Zoekcalls | Ruwe resultaten | Client-pass |
|---|---:|---:|---:|
| `EBAY_NL:NL` | 644 | 1.751 | 1.751 |
| `EBAY_NL:DE` | 644 | 1.630 | 1.630 |
| `EBAY_DE:DE` | 644 | 1.344 | 1.344 |
| `EBAY_DE:NL` | 644 | 1.060 | 1.060 |

**Import en productie-admission (add-only via bestaande `MeasuredOfferImporter`):**

- 691 unieke gemeten, door de engine geaccepteerde aanbiedingen (A/D 196 + checkpoint-recovery 50 + ledger-recovery 445).
- Classificatie: 279 `READY_TO_ACTIVATE`, 25 `ALREADY_ACTIVE`, 387 `PART_ALREADY_BUYABLE`, 0 `NEEDS_EVIDENCE`, 0 `REJECTED`.
- Daadwerkelijk add-only geschreven: **368** = 224 eerste aanbiedingen (één per nieuw onderdeel) + 144 zichtbare extra aanbiedingen op bestaande onderdelen. De 55 extra `READY_TO_ACTIVATE`-aanbiedingen voor 47 al geactiveerde nieuwe onderdelen zijn volgens het bestaande beleid "één eerste kooplink per nieuw onderdeel" niet geïmporteerd; ze blijven beschikbaar in de run store voor latere keuze-uitbreiding. 25 aanbiedingen waren al ACTIVE.
- Alle 368 geïmporteerde aanbiedingen zijn in productie direct koopbaar (`368/368` in de verse buyable-snapshot; 0 ontbrekend).

**Afgewezen kandidaten (alleen met aantoonbare reden; ontbrekend bewijs blijft NEEDS_EVIDENCE):**

- Live A/D: 3.257 afgewezen kandidaten. Reason-codes (tellingen kunnen elkaar overlappen): `PART_NUMBER_MISMATCH` 3.147; `BUNDLE_OR_KIT` 413; `CONTRADICTORY_MATCH` 171; `CONFLICTING_TITLE_PART_NUMBER` 151; `CONFLICTING_MPN` 20.
- Ledger-recovery: 53 afgewezen (o.a. `CONFLICTING_MPN` 49); 1.132 kandidaten bleven open met als belangrijkste blokkades `PRODUCT_IDENTITY_EVIDENCE_MISSING` (1.105), `SHIPPING_NOT_CONFIRMED` (27), `CONFLICTING_MPN` (49) en `PRODUCT_TYPE_CONFLICT` (4).
- Checkpoint-recovery: 10 afgewezen (`CONFLICTING_MPN`); 123 bleven open met `PRODUCT_IDENTITY_EVIDENCE_MISSING`.
- Hoge verzendkosten zijn nooit als afwijzingsreden gebruikt; alleen ontbrekend of conflicterend bewijs leidt tot REVIEW of REJECT.

**Prioriteit D — modelfocus**

MS 362 (35), MS 880 (35), BR 500 (13), MS 660 (26), MS 461 (14), MS 441 (35), MS 460 (4), MS 500i (31), FS 460 (35), FS 240 (21), FS 130 (11) zijn geselecteerd. Daarvan zijn 218 onderdelen live afgerond (49 ACCEPT-onderdelen / 58 aanbiedingen, 79 REJECT, 41 REVIEW, 49 NO_LISTING_FOUND); 42 geselecteerde D-onderdelen zijn niet gestart (`NOT_RUN`) en hun checkpoints staan klaar voor hervatting.

---

## C. Nederlandse en Duitse uitbreiding

### Uitsplitsing per marktplaats

| Marktplaats | Nieuwe offers gemeten/geaccepteerd | Geïmporteerd ACTIVE | NL-levering bevestigd | DE-levering bevestigd | Nieuwe unieke koopbare onderdelen |
|---|---:|---:|---:|---:|---:|
| Amazon.nl | 0 | 0 | 0 | 0 | 0 (1.638 bestaande offers behouden) |
| Amazon.de | 0 | 0 | 0 | 0 | 0 (1.962 bestaande offers behouden) |
| eBay.nl | 57 | 57 | 57 | 0 | 15 |
| eBay.de | 311 | 311 | 123 (122 NL-only + 1 beide) | 189 (188 DE-only + 1 beide) | 209 |
| **Totaal eBay** | **368** | **368** | **180** (179 NL-only + 1 beide) | **189** (188 DE-only + 1 beide) | **224** |

- **eBay.nl:** 15 nieuwe eerste aanbiedingen (15 nieuwe onderdelen) + 42 extra aanbiedingen op bestaande onderdelen. Alle 57 zijn NL-leverbaar; geen enkele is DE-leverbaar.
- **eBay.de:** 209 nieuwe eerste aanbiedingen (209 nieuwe onderdelen) + 102 extra aanbiedingen op bestaande onderdelen. Daarvan zijn 188 DE-only, 122 NL-only en 1 beide; de 102 extra aanbiedingen zijn alle NL-leverbaar (cross-border koopkans voor NL-bezoekers).
- **Nieuwe onderdelen naar leveringsmarkt:** 35 NL-only + 1 beide = **36 nieuwe NL-koopbare onderdelen**; 188 DE-only + 1 beide = **189 nieuwe DE-koopbare onderdelen**. Van de 144 extra aanbiedingen zijn er 144 NL-leverbaar en 0 DE-leverbaar.

### Productiedekking voor en na

| Dekking | Vóór | Na | Verschil |
|---|---:|---:|---:|
| Unieke koopbare onderdelen | 7.787 | 8.011 | +224 |
| NL-levering | 7.632 | 7.668 | +36 |
| DE-levering | 3.927 | 4.116 | +189 |
| Beide markten | 3.772 | 3.773 | +1 |
| Alleen NL | 3.860 | 3.895 | +35 |
| Alleen DE | 155 | 343 | +188 |

Aanvullende productiemeting (`coverage.json`): eBay.nl 9.067 store-offers, eBay.de 4.292; eBay.nl bevestigd naar DE 757, eBay.de bevestigd naar NL 4.310, dual-market eBay-offers 3.788. Hiermee is de NL/DE-balans in nieuwe aanbiedingen (180 NL-leverbaar versus 189 DE-leverbaar) vrijwel gelijk; het verschil in **nieuwe unieke onderdelen** (36 NL versus 189 DE) komt doordat 102 van de 123 NL-leverbare eBay.de-offers extra aanbiedingen op al bestaande NL-koopbare onderdelen zijn, terwijl nieuwe exacte MPN-matches in de live batches vaker DE-only zijn.

### Waarom weinig nieuwe NL-onderdelen? — vijf statussen

De vijf statussen zijn hieronder gescheiden op de live A/D-batches (644 onderdelen, 3.834 kandidaten) en de bewijsaanvulling op bestaande registers.

| Status | Live A/D-batches | Aanvullend bewijsherstel |
|---|---|---|
| 1. Geen geschikte aanbieding gevonden | 369 van 644 onderdelen zonder ACCEPT/REVIEW; 3.257 kandidaten met aantoonbare afwijzingsreden | 53 afgewezen ledger-kandidaten + 1.132 nog onvolledige kandidaten (geen afwijzing) |
| 2. Geschikte aanbieding, verzending NL onbekend | 66 REVIEW-kandidaten (`SHIPPING_UNKNOWN`) | 27 kandidaten met `SHIPPING_NOT_CONFIRMED` (naast 1.105 met ontbrekende productidentiteit) |
| 3. Geschikte aanbieding, verzending NL uitgesloten | 0 REVIEW-kandidaten met `DOES_NOT_SHIP` | Niet als REJECT vastgelegd; hoge verzendkosten zijn geen afwijzingsreden |
| 4. Geschikte aanbieding, verzending NL bevestigd maar bewijs onvolledig | 315 REVIEW-kandidaten (`SHIPS_TO_NL_CONFIRMED`, vooral ontbrekende MPN/productidentiteit) | Open ledger-kandidaten blijven grotendeels op productidentiteit geblokkeerd; 444 ledger-kandidaten zijn met `getItem`-bewijs afgerond |
| 5. Bewijs compleet en ACTIVE | 196 live ACCEPT-aanbiedingen (11 NL-leverbaar, 185 DE-only; waarvan 1 beide) + 50 checkpoint-recovery ACCEPT (2 NL, 48 DE) | 445 ledger-recovery ACCEPT (438 NL-leverbaar, 7 DE-only); na productie-admission **368 geïmporteerd ACTIVE: 180 NL-leverbaar en 189 DE-leverbaar** |

**Conclusie NL/DE:** de Nederlandse dekking groeit vooral via extra keuzemogelijkheden (180 NL-leverbare nieuwe aanbiedingen) en 36 nieuwe unieke NL-onderdelen. Het aantal nieuwe unieke NL-onderdelen blijft lager omdat exacte MPN-matches op eBay.de vaker alleen naar DE leveren (188 van 209 nieuwe eBay.de-aanbiedingen) en eBay.nl minder exacte matches opleverde (15 nieuwe eerste aanbiedingen). De DE-only-aanbiedingen zijn behouden; er is geen bestaande ACTIVE-aanbieding verwijderd of overschreven.

---

## D. Productieverificatie

Read-only uitgevoerd na deploy met `scripts/phase130_production_verify.mjs`; **geen affiliatelinks geopend** (`affiliate_links_opened: false`). Alleen eigen pagina's, sitemaps en de bestaande productie-API's zijn bevraagd.

- **Productieversie:** `/api/version` HTTP 200, commit `6a4879c36df20f416550325f28ecbf40d4acd56f`, branch `main`, environment `production`, deployed_at `2026-12-20T19:29:52.412Z`; database connected/persistent, schema_version 4.
- **Buyable/coverage:** HTTP 200; `active_offers_total` 17.907; unieke onderdelen 8.011; NL 7.668; DE 4.116; beide 3.773; alleen NL 3.895; alleen DE 343; Amazon 3.600 (2.180 onderdelen); eBay 14.307 (6.675 onderdelen). Alle 368 geïmporteerde aanbiedingen zijn koopbaar; geen ontbrekende onderdelen.
- **Nieuwe/gewijzigde onderdeelpagina's:** **369/369 aanbieding-pagina-controles geslaagd** over **359 unieke pagina's** (170 NL, 189 DE): HTTP 200, directe eBay-itemlink aanwezig, host en marketplace correct, `campid=5339245312` aanwezig, juiste `mkrid` (1346-53482-19255-0 voor eBay.nl, 707-53477-19255-0 voor eBay.de), `customid=sd_eb_` aanwezig, marktplaatsmarkering aanwezig en geen link naar een aanbieding zonder bevestigde levering voor die pagina. 356 van de 369 controles tonen het geïmporteerde item als zichtbare aanbieding; bij 13 extra aanbiedingen op bestaande onderdelen toont de pagina een andere gevalideerde ACTIVE-aanbieding voor hetzelfde onderdeel/dezelfde markt (alle 13 pagina's hebben een geldige directe kooplink; de extra aanbieding blijft ACTIVE in het archief).
- **SEO-publicatiestatus van de gecontroleerde pagina's:** 120 NL- en 72 DE-pagina's staan op `index, follow`; 50 NL- en 117 DE-pagina's staan op `noindex, follow` volgens de bestaande gates. Geen enkele pagina is handmatig opengesteld.
- **Sitemap/indexatie:** `sitemap.xml` HTTP 200 met `sitemap-nl.xml` (4.928 URL's, 3.905 onderdeel-URL's, 3.843 unieke onderdelen) en `de/sitemap.xml` (3.390 URL's, 2.386 unieke onderdelen). Alle 543 nieuwe Wave 7-pagina's staan in de NL-sitemap; 280 daarvan ook in de DE-sitemap. Van de 224 nieuwe koopbare onderdelen staan 80 in de NL-sitemap en 72 in de DE-sitemap; 144 staan in geen van beide (bestaande H1–H7-gates: o.a. geen gepubliceerde modelfitment, generieke hardware/control-naam of niet-Nederlandse schone naam).
- **Analytics (read-only):** cold 1.664 ms, warm 2.104 ms; beide HTTP 200 met `complete: true`, `rows_read == db_row_count` (550.029 respectievelijk 550.030), `row_cap_applied: false`, 2.889 clickdetailrijen, 0 niet-canonieke rijen. `total_events` steeg met 1.589 tijdens de meetperiode; `real_affiliate_clicks` delta 0; 9 test/bot-events. De warme respons was niet byte-identiek door live teller-updates; er is geen prestatieverbetering geclaimd.

---

## E. Oplevering

**PR's en commits**

- **PR #461** — Phase 130 implementatie, data, checkpoints en importbewijs: gemerged als squash `6a4879c36df20f416550325f28ecbf40d4acd56f`.
- **CI PR #461:** 10/10 checks groen (`quality-gate`, `trust-audit`, `browser-e2e`, 6× `node-contract-shard`, `node-contract-tests`).
- **Productie:** automatische Render-deploy vanaf `main`; `/api/version` bevestigt `6a4879c36df20f416550325f28ecbf40d4acd56f` om 19:29:52Z.
- **Docs-PR (direct volgend):** deze rapportage, `output/phase130/production_verification.json`, `output/phase130/sitemap_indexation_check.json`, `output/phase130/report_metrics.json` en de bijwerking van `docs/AGENT_COORDINATION.md`.

**Nieuwe resultaten**

- 368 nieuwe ACTIVE eBay-aanbiedingen (57 eBay.nl / 311 eBay.de).
- 224 nieuwe unieke direct koopbare onderdelen (7.787 → 8.011).
- 144 extra aanbiedingen op 134 bestaande koopbare onderdelen.
- 241 ledger-items hersteld; 42 Fase 129 REVIEW-kandidaten centraal geregistreerd (30 nieuw, 12 bestaand).
- 543 nieuwe Wave 7-indexeerbare pagina's binnen de bestaande gates; 56 daarvan horen bij nieuwe koopbare onderdelen van Fase 130.
- 0 bestaande ACTIVE-aanbiedingen verwijderd of overschreven.

**Checkpointstatus**

- 686 geselecteerde onderdelen (426 Priority A + 260 Priority D); 644 live voltooid (426 A + 218 D); 42 Priority D niet gestart (`NOT_RUN`) met bewaarde checkpoints in `output/phase130/checkpoints` en status in `output/phase130/ebay_acquisition.json`.
- Alle 644 voltooide live checkpoints staan in `output/phase130/live_checkpoints`; centraal ledger: 1.752 items totaal, 1.389 open, 361 hersteld, 2 afgewezen, 0 stale.
- Open bewijsproblemen: 1.389 ledger-kandidaten (vooral ontbrekende productidentiteit/MPN), 381 live REVIEW-kandidaten, 123 checkpoint-reviewkandidaten zonder identiteitsbewijs, 55 extra `READY_TO_ACTIVATE`-aanbiedingen voor 47 al geactiveerde nieuwe onderdelen (niet geïmporteerd door één-eerste-kooplinkbeleid), 144 nieuwe onderdelen op `noindex, follow`, en geen officiële Amazon-API-toegang.

**API-quotum**

| Meting | Waarde |
|---|---:|
| Startquotum (18:20Z, vóór A-run) | 4.020 remaining (limiet 5.000; reset 2026-12-21T08:00Z) |
| Eindquotum (19:21Z, `quota_final.json`) | **250 remaining** (limiet 5.000; count 4.750; reset 2026-12-21T08:00Z; blocked `false`) |
| Quotumdelta gemeten | 3.770 |
| Getelde scriptcalls | **3.783** (2.576 zoek + 1.207 `getItem`); klein verschil door asynchrone telleractualisatie |
| Reserve | 120 calls; eindstand 250 > 120 (130 calls marge) |
| HTTP 429 / rate-limit stops | **0** |

**Niet opgeloste bewijsproblemen**

1. Amazon.nl/Amazon.de: geen officiële API-toegang; 0 nieuwe Amazon-aanbiedingen, bestaande 3.600 ACTIVE behouden.
2. 1.389 open ledger-kandidaten en 381 live REVIEW-kandidaten wachten op ontbrekend productidentiteits-/MPN-bewijs of verzendbewijs; niets daarvan is afgewezen of geactiveerd zonder bewijs.
3. 13 geïmporteerde extra aanbiedingen zijn ACTIVE in het archief maar niet de primaire zichtbare aanbieding op de pagina (de pagina toont een andere gevalideerde ACTIVE-aanbieding voor hetzelfde onderdeel); verdere keuze-uitbreiding kan later via de bestaande weergavelogica.
4. 144 nieuwe koopbare onderdelen blijven `noindex, follow` omdat zij niet aan de bestaande H1–H7-publicatiegates voldoen; de gates zijn niet versoepeld.
5. 42 Priority D-checkpoints en de 55 extra ready-aanbiedingen blijven klaar voor een volgende ronde na de dagelijkse quotumreset.
