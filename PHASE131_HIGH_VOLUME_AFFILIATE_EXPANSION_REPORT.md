# Fase 131 — High-Volume Growth, Evidence Recovery & NL Expansion

**Datum:** 2026-12-20 (UTC)
**Repository:** `gel2701/stihl-decoder` — `https://www.stihldecoder.nl`
**Startpunt:** `main` `d6e64554e830cde835d9127b4f5fc847ac4a5dd9` (Fase 130, PR #461/#462)
**Productiecommit:** `1cc5130a4374d1c7c89ba4b08edc619241d6c6b9` (PR #463, squash-merge; live bevestigd vanaf 21:58:42Z; laatste `/api/version`-meting `deployed_at` 22:03:03.153Z)
**Brongegevens:** `output/phase131/**` (baseline, importbewijs, offline audit, checkpoints, SEO-audit, productieverificatie, `report_metrics.json`).

> Alle cijfers zijn gemeten uit de productie-API's, de gecommitte archieven en de bewaarde Fase 131-output. Geen bestaande gate is versoepeld. Geen echte affiliatelink is geopend voor tests. Nieuwe imports zijn add-only uitgevoerd via de bestaande `MeasuredOfferImporter`.

---

## A. Resultaten

| KPI | Vóór | Na | Delta |
|---|---:|---:|---:|
| ACTIVE totaal | 17.907 | 18.142 | **+235** |
| Amazon ACTIVE | 3.600 | 3.600 | 0 |
| eBay ACTIVE | 14.307 | 14.542 | **+235** |
| Unieke koopbare onderdelen | 8.011 | 8.022 | **+11** |
| NL-koopbare onderdelen | 7.668 | 7.670 | **+2** |
| DE-koopbare onderdelen | 4.116 | 4.129 | **+13** |
| GSC-top 500 zonder kooplink | 319 | 319 | 0 |
| Open NEEDS_EVIDENCE | 1.389 | 1.091 | **−298** |
| Indexeerbare onderdelenpagina's | 3.843 | 3.843 | 0 |

**Toelichting bij de tabel**

- **Archief en productie:** het gecommitte eBay-archief groeide van 11.759 naar 12.031 ACTIVE (+272: 261 bestaande kansen + 11 nieuwe Priority D-aanbiedingen). De productie-API toont +235 ACTIVE eBay-aanbiedingen (14.307 → 14.542). Het verschil van 37 komt doordat die aanbiedingen al in de productie-persistent-store aanwezig waren onder dezelfde itemsleutel; de bootstrap voegt alleen ontbrekende sleutels toe. Alle 8.011 bestaande koopbare onderdelen zijn behouden (0 ontbrekend).
- **Marktverdeling:** beide markten 3.773 → 3.777 (+4), alleen NL 3.895 → 3.893 (−2), alleen DE 343 → 352 (+9). De 11 nieuwe unieke onderdelen zijn alle DE-only; daarnaast leverden 2 bestaande DE-only-onderdelen nieuwe NL-levering en 2 bestaande NL-only-onderdelen nieuwe DE-levering.
- **Amazon ongewijzigd:** 3.600 ACTIVE / 2.180 onderdelen (Amazon.nl 1.638 offers, Amazon.de 1.962 offers). Geen officiële Creators API-toegang; alleen bestaande registers en archieven zijn geïnventariseerd. Geen tracking- of subattributie gewijzigd.
- **NEEDS_EVIDENCE:** 298 open kandidaten afgesloten: 215 kandidaten kwamen overeen met een geïmporteerde ACTIVE-aanbieding, 30 waren een exact equivalent duplicaat van een al ACTIVE aanbieding en 53 zijn met bewijs afgewezen. Recovered 361 → 606, rejected 2 → 55, open 1.389 → 1.091 (totaal 1.752). Alle 1.091 resterende open kandidaten hebben een vastgelegde volgende bewijsstap.
- **Indexatie:** geen enkele gate versoepeld. Wave 7-cohort blijft vol op 3.000/3.000; geen nieuwe indexeerbare pagina's. De 144 `noindex`-onderdelen van Fase 130 en de 11 nieuwe onderdelen van Fase 131 zijn per gate geanalyseerd (zie §C).

---

## B. Bestaande aanbiedingen benut

### Priority 1 — 55 READY_TO_ACTIVATE-aanbiedingen

Alle 55 aanbiedingen zijn opnieuw door de bestaande admission gehaald met een verse productiesnapshot. De oude blokkade "één eerste kooplink per nieuw onderdeel" is alleen voor aantoonbaar verschillende eBay-aanbiedingen opgeheven; dezelfde verkoper + hetzelfde product blijft een duplicaat.

| Uitkomst | Aantal |
|---|---:|
| Geïmporteerd ACTIVE | **48** |
| — zichtbaar als alternatief (andere verkoper/marktplaats) | 46 |
| — nieuwe leveringsmarkt NL | 2 |
| — nieuwe leveringsmarkt DE | 2 |
| Exact duplicaat (zelfde verkoper + GTIN/MPN/product) | 7 (5 archief + 2 binnen batch) |
| Al ACTIVE | 0 |
| Op bewijs wachten | 0 |

### Overige 243 eerder geblokkeerde aanbiedingen

| Uitkomst | Aantal |
|---|---:|
| Geïmporteerd ACTIVE | **213** |
| Exact duplicaat | 30 (23 archief + 7 binnen batch) |
| Niet geïmporteerd | 0 |

**Totaal Priority 1/2-bulk:** 261 nieuwe ACTIVE-aanbiedingen op 236 bestaande koopbare onderdelen. Naar marktplaats: 61 eBay.nl en 200 eBay.de. Levering: 216 NL-leverbaar (waarvan 214 extra op al NL-koopbare onderdelen en 2 die een DE-only-onderdeel NL-koopbaar maken) en 45 DE-leverbaar (43 extra op al DE-koopbare onderdelen en 2 die een NL-only-onderdeel DE-koopbaar maken). Geen enkel nieuw uniek onderdeel in deze bulk; dit waren bestaande productiekoopkansen.

### Priority 2 — 13 eerder niet-zichtbare ACTIVE-aanbiedingen

- **Oorzaak:** `getPartAffiliateOffers` bewaarde per marktplaats slechts één eBay-aanbieding en `consolidateOffersForDisplay` sloeg eBay-alternatieven over.
- **Herstel:** alle verschillende eBay-aanbiedingen blijven bewaard; consolidatie toont één primaire aanbieding per slot en toont andere verkopers, marktplaatsen en productvarianten als aparte compacte alternatieven. Exacte duplicaten (zelfde verkoper, marktplaats en GTIN/MPN/genormaliseerde titel) worden onderdrukt via `sameCommercialEbayOffer`.
- **Resultaat in productie:** **12 van de 13** aanbiedingen zijn nu als afzonderlijke extra koopoptie zichtbaar. Eén aanbieding (`42057909300`, item `116388021631`, verkoper `maxxedpc`) is een exact commercieel duplicaat van het al getoonde item `116388021480` van dezelfde verkoper en blijft daarom terecht onderdrukt. Alle 13 pagina's zijn gecontroleerd; de bestaande primaire aanbieding is nergens verwijderd.

**Zichtbaarheid in productie:** van de 272 geïmporteerde aanbiedingen zijn er 270 direct zichtbaar (119 als primaire knop, 151 als extra optie). De 2 niet-zichtbare zijn aantoonbaar equivalente aanbiedingen van dezelfde verkoper als een al getoonde aanbieding (`11241900600` verkoper `die-moped-metzger`; `11410873005` verkoper `sawpartsbybechtold`) en worden door de bestaande duplicaatregel onderdrukt. Op 142 pagina's staan meerdere verschillende eBay-items.

---

## C. Grote batchresultaten

### Prioriteit 3 — 42 open Priority D-checkpoints

De 42 `NOT_RUN`-checkpoints van Fase 130 zijn hervat met de bestaande checkpoints en de bestaande dual-market engine. Vooraf is de echte quota gemeten: **240 remaining** (limiet 5.000, reset 2026-12-21T08:00Z). De veiligheidsreserve van 120 calls is gehandhaafd, dus maximaal 120 calls waren beschikbaar.

| Meting | Waarde |
|---|---:|
| Geselecteerde open checkpoints | 42 |
| Deze fase afgerond | **28** (26 in ronde 1 + 2 in ronde 2) |
| Nog open bewaard | **14** (checkpointbestanden aanwezig) |
| Beslissingen | 11 ACCEPT, 13 NO_LISTING_FOUND, 2 REVIEW, 2 REJECT, 14 NOT_RUN |
| Nieuwe ACTIVE-aanbiedingen | **11** |
| Nieuwe unieke koopbare onderdelen | **11** (alle DE-only, eBay.de) |
| Nieuwe NL-koopbare onderdelen | 0 |
| Nieuwe DE-koopbare onderdelen | 11 |
| Script-getelde API-calls | 124 (112 zoek + 12 `getItem`) |
| Gemeten quotumdelta | 120 (240 → 120 remaining; 0× HTTP 429) |
| Hergebruikt bewijs | 1 |
| Aangevuld bewijs | 12 |
| REVIEW-kandidaten | 13 op 2 onderdelen (10× NL-levering bevestigd, 3× onbekend) |
| Afgewezen kandidaten | 47 (reason-codes: `PART_NUMBER_MISMATCH` 47, `BUNDLE_OR_KIT` 1; elkaar overlappend) |

**Open checkpoints (14):** `41806407301`, `41806410800`, `90223411371`, `41801213301`, `41800341501`, `41801207106`, `41801215802`, `41801223003`, `41377107136`, `41800200201`, `41801213004`, `41801226703`, `41801226801`, `41801829501`. Ze staan in `output/phase131/open_checkpoints_14.json`; de tussentijdse checkpointbestanden staan in `output/phase131/live_checkpoints/`.

### Prioriteit 4 — REVIEW- en NEEDS_EVIDENCE-herstel

Uitgevoerd zonder nieuwe API-calls, met de bestaande evidence registry, het centrale ledger en de bestaande `ReviewEvidenceBatch`:

| Bron | Kandidaten | ACCEPT | NEEDS_EVIDENCE | REJECTED | Belangrijkste blokkade |
|---|---:|---:|---:|---:|---|
| Centrale ledger (open na eerste reconciliatie) | 1.303 items / 903 onderdelen | 159 (147 onderdelen) | 1.091 | 53 | `PRODUCT_IDENTITY_EVIDENCE_MISSING` 1.068; `SHIPPING_NOT_CONFIRMED` 23 |
| Live REVIEW uit Fase 130 | 381 ruwe items / 150 onderdelen | 50 (46 al ACTIVE + 4 equivalent duplicaat) | 321 | 10 | Alle 321: `PRODUCT_IDENTITY_EVIDENCE_MISSING`; afgewezen: `CONFLICTING_MPN` |

- Van de 159 offline geaccepteerde ledger-kandidaten zijn er 129 na import als ACTIVE-aanbieding terug te vinden; 30 zijn een exact equivalent duplicaat van een al ACTIVE aanbieding. Samen met de 86 kandidaten die al bij de eerste import zijn gematcht, zijn 215 ledger-kandidaten aan een ACTIVE-aanbieding gekoppeld.
- De 53 ledger-afwijzingen zijn alleen op aantoonbaar conflict gezet (`CONFLICTING_MPN` 49, `PRODUCT_TYPE_CONFLICT` 4). Hoge verzendkosten zijn nooit als afwijzingsreden gebruikt.
- Alle 1.091 resterende open ledger-items zijn voorzien van `phase131_offline_review` met de gemeten volgende bewijsstap. De 321 live REVIEW-kandidaten wachten op productidentiteit/MPN-bewijs; 315 hadden eerder al NL-levering bevestigd. Geen brede zoekopdracht is uitgevoerd waar alleen gericht bewijs ontbrak.
- **Kennisbank:** `node scripts/wave8i_knowledge_recovery.mjs` meldde `KNOWLEDGE_BANK_ACCESS_UNAVAILABLE`. Workstationpad: `C:\Users\GelliusSnippe\.agents\stihl-knowledge-bank`; cloud-bundle: `gel2701/stihl-knowledge-bank-derived` (niet gemount in deze sandbox). Er zijn geen feiten geïmporteerd of verzonnen.

### Prioriteit 4/8 — Amazon-inventarisatie (offline)

`node scripts/phase117_evidence_recovery.mjs` (read-only, exit 0): 22 archief-fases, 18.971 observaties, 9.023 kandidaten: 8.593 `NEEDS_EVIDENCE`, 112 `REJECTED`, **318 `READY_FOR_ACTIVATION`** (allen Route B). Alle 318 zijn al gedekt op dezelfde marktplaats in productie; 0 nieuwe koopkansen, 0 nieuwe Amazon-activaties. Opgeschorte aanbiedingen (34) en foutieve matches (77) blijven buiten gebruik. Amazon blijft 3.600 ACTIVE / 2.180 onderdelen.

### Prioriteit 5 — live onderzoeksomvang en API-efficiëntie

- **Nieuw live onderzocht:** 28 unieke onderdelen (de 28 hervatte Priority D-checkpoints; geen bestaande live checkpoints opnieuw gedaan).
- **Bekende kandidaten opnieuw beoordeeld:** 1.303 centrale ledger-items over 903 onderdelen en 381 live REVIEW-items over 150 onderdelen. Deze groepen overlappen deels en zijn niet als nieuwe unieke onderdelen bij de 28 opgeteld.
- **API-calls:** 112 Browse-zoekcalls + 12 `getItem` = 124 script-geteld; gemeten quotumdelta 120 (klein verschil door asynchrone telleractualisatie). **Geen 429.**
- **Opbrengst per 100 calls (gemeten quotumdelta):** 9,17 nieuwe ACTIVE-aanbiedingen (mag niet direct vergeleken worden met de bulk-import zonder calls), 9,17 nieuwe unieke koopbare onderdelen (alle DE-only), 0 nieuwe unieke NL-onderdelen. De 261 bestaande kansen zijn add-only geïmporteerd zonder nieuwe API-calls.
- **Restquotum:** 120 remaining (limiet 5.000, count 4.880, reset 2026-12-21T08:00Z, blocked `false`). De reserve van 120 is exact gehaald; de 14 resterende checkpoints wachten op de volgende quotumronde.
- **Waarom de ambitie niet is gehaald:** de dagquota liet na de reserve nog maar 120 calls toe. Daardoor konden 28 van de 42 checkpoints en geen grote nieuwe 800–1.200-ronde worden uitgevoerd. De resterende calls zijn niet boven de reserve gebruikt. De 261 bestaande kansen zijn wel volledig benut.

### Prioriteit 9 — SEO en indexatie

- **Wave 7-cohort:** 3.000/3.000 enabled; `MAX_WAVE7_COHORT_SIZE = 3000`; resterende capaciteit 0. Geen gate of plafond versoepeld.
- **144 Phase 130-onderdelen op `noindex, follow`:** alle 144 falen op `COHORT_CAPACITY_AVAILABLE`; daarnaast 54 op `NOT_GENERIC_HARDWARE_OR_CONTROL` en 22 op `PUBLISHED_MODEL_FITMENT`. Geen enkel onderdeel faalde op naamkwaliteit, encoding of NON_NL. **70** onderdelen halen alle inhoudsgates maar worden alleen door het volle cohortplafond geblokkeerd.
- **11 nieuwe Fase 131-onderdelen:** 11 op `noindex, follow`, 0 in de NL- of DE-sitemap; 5 falen op generieke hardware/control, 6 halen de inhoudsgates maar zijn door het cohortplafond geblokkeerd.
- **Indexeerbare pagina's:** 3.843 vóór en na; NL-sitemap 3.843 unieke onderdelen, DE-sitemap 2.388 unieke onderdelen (live meting). Er is geen automatische indexatie toegevoegd en er zijn geen publicatiegegevens verzonnen.

### NL/DE-uitsplitsing van de nieuwe aanbiedingen

| Levering | Aantal nieuwe aanbiedingen | Waarvan nieuwe unieke koopbare onderdelen |
|---|---:|---:|
| Alleen NL-leverbaar | 216 | 2 (bestaande DE-only-onderdelen) |
| Alleen DE-leverbaar | 56 (45 bulk + 11 Priority D) | 13 (2 bestaande NL-only + 11 nieuwe DE-only) |
| Beide | 0 | 0 |
| **Totaal** | **272** | **11** |

**Conclusie NL/DE:** de Nederlandse dekking groeit met 2 nieuwe unieke NL-koopbare onderdelen en 216 nieuwe NL-leverbare aanbiedingen op bestaande onderdelen. De Duitse dekking groeit met 13 nieuwe unieke DE-koopbare onderdelen en 56 DE-leverbare aanbiedingen. De NL-ambitie van 100 extra unieke onderdelen is niet gehaald door het quotumbudget; de extra NL-aanbiedingen zijn wel add-only en direct koopbaar.

---

## D. Productieverificatie

Read-only uitgevoerd met `scripts/phase131_production_verify.mjs`; **geen affiliatelinks geopend** (`affiliate_links_opened: false`). Alleen eigen pagina's, sitemaps en de bestaande productie-API's zijn bevraagd. `overall_passed: true`.

- **Productieversie:** `/api/version` HTTP 200, commit `1cc5130a4374d1c7c89ba4b08edc619241d6c6b9`, branch `main`, environment `production`; live bevestigd vanaf 21:58:42Z (laatste meting `deployed_at` 22:03:03.153Z).
- **Coverage:** HTTP 200; `active_offers_total` 18.142; unieke onderdelen 8.022; NL 7.670; DE 4.129; beide 3.777; alleen NL 3.893; alleen DE 352; Amazon 3.600 (2.180 onderdelen); eBay 14.542 (6.686 onderdelen). Baseline 8.011/8.011 koopbare onderdelen behouden.
- **Pagina-controles:** **248/248 pagina's geslaagd** (237 pagina's van de bulk + 11 nieuwe Priority D-pagina's; 197 NL en 51 DE). Alle 272 geïmporteerde aanbiedingen zijn gedekt: 270 zichtbaar (119 primair, 151 als extra optie) en 2 aantoonbaar onderdrukt als equivalent van dezelfde verkoper. 142 pagina's tonen meerdere verschillende eBay-items. 872 eBay-ankers (427 unieke itemlinks) gecontroleerd: 0 verkeerde host, 0 verkeerde `campid`/`mkrid`/`customid`, 0 ontbrekende marktplaatsbadges, 0 niet-leverbare links op de pagina en 0 commerciële duplicaatparen getoond. De 445 herhaalde ankers zijn dezelfde aanbieding in zowel de quick-buy-knop als de aanbiedingskaart.
- **11 nieuwe onderdeelpagina's:** 11/11 HTTP 200; alle 11 tonen de geïmporteerde eBay-aanbieding; alle 11 staan op `noindex, follow` en in geen van beide sitemaps.
- **13 eerdere niet-zichtbare ACTIVE-aanbiedingen:** 12/12 verschillende aanbiedingen zijn nu zichtbaar als extra koopoptie; 1 is een exact commercieel duplicaat van dezelfde verkoper en blijft onderdrukt. 13/13 controles geslaagd.
- **Indexatie en sitemap:** NL-sitemap 3.843 unieke onderdelen; DE-sitemap 2.388; `indexable_seo_parts` 3.843 vóór en na. Van de 248 gecontroleerde pagina's staan 114 op `index, follow` en 134 op `noindex, follow` volgens de bestaande gates.
- **GSC:** GSC-top 500 zonder kooplink 319 vóór en 319 na; de 11 nieuwe onderdelen vallen buiten deze top 500.

---

## E. Oplevering

**PR's, commits en CI**

- **PR #463** — implementatie, data, checkpoints, importbewijs en audits: head `a9fdbdcfe5dfa661c0f68d5b89697ebbe896e3da`; squash-merge op `main` als `1cc5130a4374d1c7c89ba4b08edc619241d6c6b9`.
- **CI PR #463:** 10/10 checks groen (`quality-gate`, `trust-audit`, `browser-e2e`, 6× `node-contract-shard`, `node-contract-tests`).
- **Gerichte lokale tests:** `npm run test:gate`, `tests/phase109h_production_import.test.js` 14/14, `tests/phase118_amazon_buy_options.test.js` 8/8, `tests/wave6_commercial_and_integrity.test.js` 5/5, `tests/phase130_review_evidence_dedupe.test.js` 2/2; `git diff --check` schoon.
- **Productie:** automatische Render-deploy vanaf `main`; `/api/version` bevestigt `1cc5130a4374d1c7c89ba4b08edc619241d6c6b9`; productieverificatie `overall_passed: true`.
- **Deze docs-PR:** dit rapport, `output/phase131/production_verification.json`, `output/phase131/report_metrics.json`, `output/phase131/seo_indexation_audit.json`, de verificatie- en auditoutput en de bijwerking van `docs/AGENT_COORDINATION.md` en het releaselog.

**API-quotum**

| Meting | Waarde |
|---|---:|
| Startquotum (21:45Z) | 240 remaining (limiet 5.000; count 4.760; reset 2026-12-21T08:00Z) |
| Eindquotum (21:50Z) | **120 remaining** (limiet 5.000; count 4.880; reset 2026-12-21T08:00Z; blocked `false`) |
| Quotumdelta | 120 calls |
| Script-getelde calls | 124 (112 zoek + 12 `getItem`) |
| Reserve | 120 calls; eindstand 120 = exacte ondergrens |
| HTTP 429 / rate-limit stops | 0 |

**Checkpointstatus**

- 42 open Priority D-checkpoints: 28 afgerond, 14 open bewaard in `output/phase131/live_checkpoints` en `output/phase131/open_checkpoints_14.json`.
- Centraal ledger: 1.752 items totaal, 1.091 open, 606 hersteld, 55 afgewezen, 0 stale. Alle 1.091 open items hebben een vastgelegde volgende bewijsstap.
- Open bewijsproblemen: 1.091 ledger-kandidaten (1.068 productidentiteit/MPN, 23 verzending), 321 live REVIEW-kandidaten zonder productidentiteitsbewijs, 13 REVIEW-kandidaten uit de 28 hervatte checkpoints, 14 open Priority D-checkpoints, 318 Amazon READY-kandidaten die al gedekt zijn, en 70 + 6 onderdelen die alleen door het volle Wave 7-cohortplafond niet indexeerbaar zijn.

**Aanbevolen vervolgbatches**

1. **Na de quotumreset (2026-12-21T08:00Z):** hervat de 14 open Priority D-checkpoints met de bestaande checkpoints en `scripts/phase131_ebay_acquisition.mjs --selection output/phase131/open_checkpoints_14.json` (eerst een selectiebestand met `checkpoint_dir: output/phase130/checkpoints` maken). Reken op 4–6 calls per onderdeel; houd de reserve van 120 aan.
2. **Gericht bewijsherstel:** pak de 23 ledger-kandidaten met alleen `SHIPPING_NOT_CONFIRMED` als eerste aan met gerichte shipping-/itemverzoeken; daarna de 321 live REVIEW-kandidaten en 1.068 ledger-kandidaten met `PRODUCT_IDENTITY_EVIDENCE_MISSING` (eerst bestaande registry/archief, alleen waar nodig één gericht `getItem`).
3. **NL-first selectie:** prioriteer na de reset onderdelen die DE-only zijn en GSC-impressies hebben, en eBay.de-aanbiedingen met bevestigde NL-levering. De 2 nieuwe NL-koopbare onderdelen uit deze fase laten zien dat extra NL-dekking vooral uit cross-border DE-aanbiedingen komt.
4. **SEO:** laat de eigenaar beslissen over het Wave 7-cohortplafond (70 + 6 inhoudsgeldige onderdelen wachten daarop) en verzamel gepubliceerde modelfitment voor de 22 onderdelen die dat missen. Geen gate versoepelen zonder bewijs.
5. **Amazon:** wacht op officiële Creators API-toegang of bestaande eigenaarsvrijgave met hersteld bewijs; de 318 READY-kandidaten zijn al gedekt en leveren geen nieuwe koopkans.
