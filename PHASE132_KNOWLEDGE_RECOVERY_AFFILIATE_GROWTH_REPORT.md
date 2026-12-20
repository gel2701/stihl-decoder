# Fase 132 — Knowledge Recovery & High-Volume Affiliate Expansion

**Datum:** 2026-12-20 (UTC)
**Repository:** `gel2701/stihl-decoder` — `https://www.stihldecoder.nl`
**Startpunt:** `main` `fb0afea3868aaad2581beac6ecd41d82f9347ae4` (Fase 131, PR #463/#464)
**Productiecommit Fase 132:** `7d72c80a4f9e7a9ec7d68ae77c46ca622b1d01bd` (PR #465, squash-merge; live bevestigd vanaf 23:08:36Z). **Huidige productie bij eindcontrole:** `df66c39abcc64bdb9874734738eb50731b6615c7` (PR #466, Fase 131A, live vanaf 23:22:32Z); de Fase 132-productieverificatie is op deze commit herhaald en geslaagd met dezelfde stand.
**Brongegevens:** `output/phase132/**` (baseline, kennisbronnen, offline audit, importbewijs, wachtrij/checkpoints, SEO-audit, productieverificatie, `report_metrics.json`).

> Alle cijfers zijn gemeten uit de productie-API's, de gecommitte archieven en de bewaarde Fase 132-output. Geen bestaande gate, quotumregel of bewijsregel is versoepeld. Geen echte affiliatelink is geopend. Nieuwe imports zijn add-only uitgevoerd via de bestaande `MeasuredOfferImporter`.

---

## A. Resultaten

| KPI | Vóór | Na | Delta |
|---|---:|---:|---:|
| ACTIVE totaal | 18.142 | 18.156 | **+14** |
| Amazon ACTIVE | 3.600 | 3.600 | 0 |
| eBay ACTIVE | 14.542 | 14.556 | **+14** |
| Unieke koopbare onderdelen | 8.022 | 8.022 | 0 |
| NL-koopbare onderdelen | 7.670 | 7.670 | 0 |
| DE-koopbare onderdelen | 4.129 | 4.129 | 0 |
| GSC-top 500 zonder kooplink | 319 | 319 | 0 |
| Open NEEDS_EVIDENCE (centrale ledger) | 1.091 | 1.091 | 0 |
| Indexeerbare onderdelenpagina's | 3.843 | 3.843 | 0 |

**Aanvullende gemeten standen**

| Meting | Vóór | Na | Delta |
|---|---:|---:|---:|
| eBay-archief ACTIVE | 12.031 | 12.045 | +14 |
| eBay-archief NL / DE | 7.304 / 4.727 | 7.317 / 4.728 | +13 / +1 |
| Beide markten / alleen NL / alleen DE | 3.777 / 3.893 / 352 | 3.777 / 3.893 / 352 | 0 / 0 / 0 |
| Open live REVIEW-kandidaten | 321 | 321 | 0 |
| Open checkpoint-REVIEW-kandidaten (13 items, 4 onderdelen) | 13 | 13 | 0 |
| Open Priority D-checkpoints | 14 | 14 | 0 |
| NL-sitemap / DE-sitemap unieke onderdelen | 3.843 / 2.388 | 3.843 / 2.388 | 0 / 0 |

**Toelichting bij de tabel**

- De **14 nieuwe ACTIVE-aanbiedingen** zijn alle extra eBay-alternatieven op **14 bestaande koopbare onderdelen** (13 NL-leverbaar, 1 DE-leverbaar). Het zijn géén nieuwe unieke onderdelen. Het archief groeide met 14 en de productie-API eveneens met 14; de productie-persistent-store had deze aanbiedingen niet eerder. De bestaande 8.022 koopbare onderdelen zijn alle behouden (8.022/8.022).
- **Geen nieuwe unieke koopbare onderdelen en geen nieuwe unieke NL- of DE-onderdelen.** Daarom blijven unieke koopbare onderdelen, NL, DE en de marktverdeling ongewijzigd.
- **Quotum:** de live eBay Browse-quota stond bij aanvang en einde op **120 remaining** (limiet 5.000, gebruikt 4.880, reset `2026-12-21T08:00:00.000Z`, blocked `false`). De verplichte reserve van 120 calls liet **0 live calls** toe. De ambitie van 800–1.200 live onderzochte onderdelen, 300–500 nieuwe ACTIVE, 150–250 nieuwe unieke onderdelen en ≥75 nieuwe unieke NL-onderdelen is daarom niet gehaald. De wachtrij van 1.014 onderdelen staat klaar voor de reset.
- **Kennisbank:** de cloud-kennisbank is deze keer wél geladen via de GitHub-integratie, maar levert geen listing-gebonden bewijs. De 1.091 ledger-kandidaten, 321 live REVIEW-kandidaten en 13 checkpoint-REVIEW-kandidaten blijven daarom `NEEDS_EVIDENCE`; 0 nieuwe ACCEPT, 0 nieuwe REJECTED.
- **Overige kansen:** 50 eerder niet-gearchiveerde ACCEPT-aanbiedingen zijn opnieuw door de bestaande importer gehaald: 14 nieuwe alternatieven geïmporteerd, 36 duplicaten/gevulde slots overgeslagen, 14 add-only ACTIVE.
- **SEO:** geen enkele gate versoepeld en geen cohortplafond verhoogd. Wave 7 blijft 3.000/3.000; 76 inhoudsgeldige onderdelen (70 uit Fase 130 + 6 uit Fase 131) blijven door het volle cohortplafond geblokkeerd.

---

## B. Prioriteit 1 — Kennisbank en beschikbare bronnen

### Toegankelijkheid en herkomst

| Bron | Werkelijke status | Bewijs |
|---|---|---|
| Werkstation `C:\Users\GelliusSnippe\.agents\stihl-knowledge-bank` | **Niet gemount** in de cloud-sandbox | Windows-pad niet aanwezig; niets verzonnen |
| Cloudrepo `gel2701/stihl-knowledge-bank-derived` (privé) | **Toegankelijk** via de GitHub-integratie | `main` commit `d042beb0ec04a4ded2bb38bc551706d41735aa2f`; manifest `import_version: wave8j-knowledge-v2` |
| Portable cloud-bundle | **15/15 brondocumenten geïnventariseerd**; originelen niet in de bundle | 5 SQLite-databases, 2 JSON-kennisgrafen, 8 ZIP-documentatiearchieven; alle 15 als geëxtraheerd gemarkeerd, 0 niet uitgepakt |
| Lokale derived-bestanden | Beschikbaar voor de bestaande loader; **niet gecommit** | `output/phase132/kb_bundle/extracted-evidence/part_evidence.jsonl`, `model_technical_facts.jsonl`, `extraction_report.json`, `manifest.json` (ruwe bundle lokaal/untracked) |
| `stihl_knowledge_bank.mjs verify --root output/phase132/kb_bundle` | `Verified 0/16 source files; derived: 3/4; drift: 0; absent: 1` | Bronoriginelen zitten niet in de portable bundle; het rapport-Markdown `reports/KNOWLEDGE_BANK_REPORT.md` is lokaal niet aanwezig |

**Kennisbankfeiten (derived):**

- `part_evidence.jsonl`: **4.749 records / 1.109 unieke onderdelen**.
  - `DOCUMENTARY_CORROBORATION`: **1.720** (1.165 `OEM_PART_NUMBER` + 555 `MODEL_COMPATIBILITY`).
  - `UNVERIFIED_SOURCE_FACT`: **3.029** (2.942 `OEM_PART_NUMBER` + 87 `MODEL_COMPATIBILITY`).
  - **0 GTIN's, 0 alternatieven, 0 servicekits**; alleen OEM- en modelcompatibiliteitsfeiten.
- `model_technical_facts.jsonl`: **5.640 records / 244 modellen** (5.607 documentary).
- Extractie: 8 archieven verwerkt, 0 niet uitgepakt, 116 keren een gedocumenteerde skip (o.a. dubbele PDF's en niet-STIHL-ruis).

### Overige daadwerkelijk beschikbare bronnen in de repository

- `data/stihl_database.db` (275.263.488 bytes), `data/stihl_database.json`, `data/parts_catalog.json`, `data/knowledge_bank_supplemental.json`.
- 8 fitment-shards (`data/parts/fitments/model_part_fitments_shard_*.jsonl.gz`) en 9 evidence-shards (`data/parts/evidence/part_fitment_evidence_shard_*.jsonl.gz`).
- Twee officiële/handleiding-PDF's: `data/harvest/phase56n/hosmanual.pdf` en `USG_Manual.pdf`, plus `official_sharpener_evidence.json`.
- `data/harvest/phase54f/observations.jsonl`, `data/sources/ghs_stihl_source_ledger.json` (Garden Hire Spares-bronledger), `data/candidate_evidence/official_manuals_web_specs.json`.
- Documentregistries (`data/document_registry.json`, `data/cross_corpus_document_registry.json`, `data/batch3_pdf_document_registry.json`) zijn **metadata-indexen**, geen originele documenten.
- **Geen ZIP-archieven en geen originele kennisbank-SQLite-bestanden in de repository**; die zitten alleen als geëxtraheerde feiten in de cloud-bundle. Volledige inventaris: `output/phase132/knowledge_sources_inventory.json`.

**Conclusie kennisbank:** de kennisbank is hergebruikt via de bestaande loader en engine, zonder tweede engine of kennisbank. De feiten zijn niet listing-gebonden en sluiten geen listing-MPN, modelcompatibiliteit of verzendbewijs. Overlap met open kandidaten: 62 ledger-items/44 onderdelen (waarvan 9 items/8 onderdelen documentary), 15 live REVIEW-items/4 onderdelen en 13 checkpoint-REVIEW-items/4 onderdelen. Aanvulling leverde **0 extra ACCEPT** op.

---

## C. Prioriteit 2 — Massaal bewijsherstel en activatie

Uitgevoerd zonder Browse-calls, met de bestaande `ReviewEvidenceBatch`/`OfferEvidenceMatcher`/`ProductIdentityIndex`, de bestaande evidence registry, het centrale ledger en de cloud-kennisbankverrijking.

| Bron | Kandidaten | Nieuw ACCEPT | NEEDS_EVIDENCE | Nieuw REJECTED | Belangrijkste blokkade |
|---|---:|---:|---:|---:|---|
| Centrale ledger open | 1.091 items (23 verzending, 1.068 productidentiteit/MPN) | 0 | 1.091 | 0 | `PRODUCT_IDENTITY_EVIDENCE_MISSING` 1.068; `SHIPPING_NOT_CONFIRMED` 23 |
| Live REVIEW uit Fase 130 | 321 items / 150 onderdelen (van 381 geëvalueerd; 50 bestaand ACCEPT, 10 bestaand REJECTED) | 0 | 321 | 0 | Alle 321: productidentiteit/MPN ontbreekt |
| Aanvullende checkpoint-REVIEW | 13 items / 4 onderdelen | 0 | 13 | 0 | Productidentiteit ontbreekt; 4 ook `DE_AFFILIATE_URL_UNAVAILABLE` |

- Alle 1.091 open ledger-items behouden hun bestaande `phase131_offline_review` met volgende bewijsstap; 0 items zijn afgesloten of afgewezen. Recovered blijft 606, rejected blijft 55, totaal ledger 1.752.
- **Bewijshergebruik oude run stores:** van de 57 eerder niet-gearchiveerde ACCEPT-aanbiedingen in oude meetbestanden waren er 7 al zichtbaar in productie-HTML. De overige 50 zijn met de bestaande productie-first add-only importer geclassificeerd: 36× `EBAY_BUTTON_ALREADY_PRESENT` (overgeslagen) en **14× `EBAY_ALTERNATIVE_VISIBLE`**.
- **Import:** 14 add-only ACTIVE toegevoegd aan `data/affiliate/ebay_offers.json` (archief 12.031 → 12.045; NL 7.304 → 7.317; DE 4.727 → 4.728; 0 updates, 0 gate-afwijzingen, 0 conflicten). Alle 14 hebben bestaande affiliateparameters met `campid=5339245312`; 13 zijn NL-leverbaar en 1 DE-leverbaar. Alle 14 staan op al bestaande koopbare onderdelen; **0 nieuwe unieke onderdelen**.
- **Kandidaten geactiveerd/open/afgewezen in Fase 132:** 14 geactiveerd (bestaande voorraad), 1.091 + 321 + 13 open gelaten, 0 nieuw afgewezen. Geen bewijs verzonnen; verzendkosten zijn geen afwijzingsreden.

### Prioriteit 4 — Amazon

- Amazon blijft **3.600 ACTIVE / 2.180 onderdelen** (Amazon.nl 1.638, Amazon.de 1.962 offers; 3.579 registry + 154 overlay). Geen nieuwe ASIN's zonder officiële Creators API-toegang of leveranciersfeed.
- De 318 eerder onderzochte READY-kandidaten zijn al gedekt; niet opnieuw onderzocht. 0 nieuwe ACTIVE, 0 trackingwijzigingen, bestaande Amazon/eBay-volgorde ongewijzigd.

---

## D. Prioriteit 3/4 — Open checkpoints, wachtrij en live quota

### 14 open Priority D-checkpoints

De 14 resterende checkpoints uit `output/phase131/open_checkpoints_14.json` zijn gecontroleerd op bestaan en productiekoopbaarheid. Geen van de 14 was in productie koopbaar of had een ACTIVE-aanbieding in het archief. De 14 broncheckpoints zijn ongewijzigd gekopieerd naar `output/phase132/checkpoints/` en opgenomen in de hervatbare wachtrij. Door het quotum zijn er deze fase **0 afgerond**; alle 14 blijven open met hun bestaande checkpointstatus.

Checkpointnummers: `41806407301, 41806410800, 90223411371, 41801213301, 41800341501, 41801207106, 41801215802, 41801223003, 41377107136, 41800200201, 41801213004, 41801226703, 41801226801, 41801829501`.

### Wachtrij voor grote eBay-batches

`output/phase132/phase132_batch_selection.json` bevat **1.014 unieke onderdelen** met **1.014 immutable checkpoints** in `output/phase132/checkpoints/`:

- **14** hervatte open Priority D-checkpoints uit Fase 130.
- **1.000** nieuwe Priority D-onderdelen: 57 voor de gevraagde modellen (MS 362 en MS 880 resterend) en 943 uit de aanvullende STIHL-modelfitmentpool (onderhouds-/slijtagedelen en cross-model fitment eerst).
- **0** Priority A: alle 319 resterende GSC-top-500-onderdelen zonder kooplink hebben al een afgerond Fase 129/130-checkpoint (147 REJECT, 56 REVIEW, 107 NO_LISTING_FOUND). Zij zijn niet opnieuw live gezocht om dubbel API-verbruik te voorkomen; de 56 REVIEW-items blijven open in de bestaande bewijsadministratie.
- Geschatte omvang: 1.014 onderdelen, uit te voeren in subbatches van 120 (`--size 120`), standaard `--reserve 120 --max-calls 3600`; automatische vervolgbatches en herstelbare checkpoints via `scripts/phase132_ebay_acquisition.mjs`. De runner is gevalideerd tegen de live quota: hij stopte vóór de eerste zoekopdracht met `QUOTA_RESERVE_REACHED` en 0 calls.

### Live eBay-uitvoering en quotum

| Meting | Waarde |
|---|---:|
| Startquotum (22:52Z) | **120 remaining** (limiet 5.000; count 4.880; reset `2026-12-21T08:00:00Z`; blocked `false`) |
| Eindquotum (23:12Z, na deploy) | **120 remaining** (ongewijzigd) |
| Reserve | 120 calls |
| Bruikbaar Browse-budget | **0 calls** |
| Werkelijk uitgevoerde Browse-zoekcalls / `getItem` | **0 / 0** |
| Live onderzochte unieke onderdelen | **0** (geen batch gestart) |
| Nieuwe live ACTIVE-aanbiedingen | 0 |
| HTTP 429 / rate-limit stops | 0 |
| Calls voor offline herstel/import | 0 Browse-calls (alleen eigen productie-API-leesacties en de read-only quota-endpoint) |

**Batchstatus:** `batch_01` (120 gepland) is niet gestart: `parts_processed: 0`, `stopped_reason: QUOTA_RESERVE_REACHED`, quota 120, reserve 120, budget 0. Alle 1.014 checkpoints staan op `NOT_RUN`/open en zijn klaar voor hervatting na de reset. Geen quota-omzeiling, scraping of kunstmatige affiliateklikken; geen echte affiliatelinks geopend.

**Hervatcommando na live quota-verificatie na `2026-12-21T08:00Z`:**

```bash
EBAY_ENABLED=true EBAY_EPN_CAMPAIGN_ID=5339245312 node scripts/phase132_ebay_acquisition.mjs --size 120 --reserve 120 --max-calls 3600
```

---

## E. Prioriteit 5/6 — GSC- en NL/DE-dekking

- **GSC-top 500 zonder kooplink:** 319 vóór en na. Alle 319 hebben al een afgerond onderzoek; er zijn geen ononderzochte GSC-top-500-onderdelen meer. De 56 REVIEW-onderdelen wachten op listing-gebonden productidentiteit; de 147 REJECT- en 107 NO_LISTING_FOUND-onderdelen zijn niet opnieuw verspild.
- **Nieuwe ACTIVE-links per markt:** 14 totaal: 13× `EBAY_NL` en 1× `EBAY_DE`.
- **Nieuwe unieke NL-koopbare onderdelen:** 0. **Nieuwe unieke DE-koopbare onderdelen:** 0. **Extra NL-aanbiedingen op bestaande onderdelen:** 13. **Extra DE-aanbiedingen op bestaande onderdelen:** 1. **Eerste kooplink voor een nog niet koopbaar onderdeel:** 0.
- **NL/DE-uitsplitsing:** NL-leverbaar 13 (alle extra op bestaande NL-koopbare onderdelen); DE-leverbaar 1 (extra op een bestaand DE-koopbaar onderdeel). Geen bestaande geverifieerde DE-only-aanbiedingen verwijderd.
- **GSC-export:** nieuwste beschikbare export (`data/gsc/gsc_export_2026-11-02_2026-11-29.json`, prioriteit `output/phase119/gsc_priority.json`, 500 kandidaten) gebruikt; geen dubbele onderzoeken.

---

## F. Prioriteit 6 — SEO-cohort en indexatie

- **Wave 7-cohort:** **3.000/3.000 enabled**; `MAX_WAVE7_COHORT_SIZE = 3000` in `src/seo/PartIndexationRegistry.js`; resterende capaciteit **0**. Indexeerbare registry: **3.843** (gelijk aan productie `indexable_seo_parts` 3.843); NL-sitemap 3.843, DE-sitemap 2.388.
- **Oorspronkelijke reden en autorisatie:** het plafond is ingevoerd met de gecontroleerde Wave 7 SEO-uitbreiding (commit `b1326c7c`, PR #268) als harde bovengrens bij het laden van de Wave 7-cohort. `scripts/build_wave7_seo_expansion.mjs` voegt alleen toe binnen resterende capaciteit en verhoogt het plafond nooit. In de repository is **geen bestaande eigenaarsautorisatie of override** voor plafondverhoging gevonden. Het plafond is ongewijzigd gelaten; een verhoging vereist een expliciete eigenaarsbeslissing en daarna een gereviewde wijziging plus incrementele herbouw binnen de bestaande H1–H7-gates.
- **76 inhoudsgeldige onderdelen geblokkeerd door het cohortplafond:** opnieuw per gate gecontroleerd: **70** uit Fase 130 en **6** uit Fase 131. Alle 76 halen alle inhoudsgates en falen uitsluitend op `COHORT_CAPACITY_AVAILABLE`; geen van de 76 staat in de NL- of DE-sitemap, niet in de indexable registry en niet in Wave 7. In de bredere controle van 235 nieuwe koopbare onderdelen (Fase 130 + 131) faalden 61 op generieke hardware/control en 22 op ontbrekende gepubliceerde modelfitment; 80 staan in de NL-sitemap en 74 in de DE-sitemap.
- **22 onderdelen zonder gepubliceerde modelfitment:** de kennisbank bevat voor deze 22 onderdelen slechts **3 records voor 1 onderdeel** (`42827808200`), alle drie `OEM_PART_NUMBER`; **0 modelcompatibiliteitsrecords**. Er is geen fitment afgeleid of toegevoegd en geen indexatie uitgevoerd.
- **Indexatie in Fase 132:** 0 nieuwe pagina's (geen nieuwe unieke onderdelen); indexeerbaar blijft **3.843** vóór en na. Geen H1–H7-gate versoepeld. Audit: `output/phase132/seo_audit.json`.

**Vereiste eigenaarsbeslissing:** verhoog `MAX_WAVE7_COHORT_SIZE` alleen na expliciete autorisatie; daarna kunnen de 76 inhoudsgeldige onderdelen via de bestaande incrementele Wave 7-procedure worden toegevoegd.

---

## G. Productieverificatie

Read-only uitgevoerd met `scripts/phase132_production_verify.mjs`; **geen affiliatelinks geopend**, geen productiemutaties. `overall_passed: true`.

- **Productieversie:** `/api/version` HTTP 200, commit `7d72c80a4f9e7a9ec7d68ae77c46ca622b1d01bd`, branch `main`, environment `production`; live bevestigd vanaf 23:08:36Z. Database connected, persistent (`persistent_disk`), `analytics_schema_ready: true`, schema 4. Na de latere merge van PR #466 (Fase 131A) is dezelfde verificatie herhaald op productiecommit `df66c39abcc64bdb9874734738eb50731b6615c7` (live vanaf 23:22:32Z) en opnieuw geslaagd (`overall_passed: true`, dezelfde KPI-standen).
- **Coverage na deploy:** ACTIVE 18.156; eBay 14.556 (6.686 onderdelen; 13.551 direct gepubliceerd / 6.258 onderdelen; 9.134 eBay.nl / 4.417 eBay.de); Amazon 3.600 (2.180 onderdelen); unieke koopbare onderdelen 8.022; NL 7.670; DE 4.129; beide 3.777; alleen NL 3.893; alleen DE 352; indexeerbaar 3.843.
- **Behoud baseline:** 8.022/8.022 bestaande koopbare onderdelen behouden (0 ontbrekend). Bestaande ACTIVE-aanbiedingen zijn niet verwijderd of gewijzigd.
- **Pagina-controles:** **14/14 pagina's geslaagd** (13 NL-pagina's, 1 DE-pagina). Alle **14/14** nieuwe aanbiedingen zijn zichtbaar als extra koopoptie (0 als primaire knop; de bestaande primaire aanbiedingen blijven staan). Alle 14 pagina's tonen meerdere verschillende eBay-items.
- **Affiliate- en leveringscontroles:** 65 eBay-ankers gecontroleerd: **0** verkeerde host, **0** ongeldige `campid`/`mkrid`/`customid`, **0** ontbrekende marktplaatsbadges, **0** niet-leverbare links op de pagina, **0** commerciële duplicaatparen getoond. Alle 14 nieuwe aanbiedingen hebben `campid=5339245312` en een bevestigde levering voor hun doelmarkt.
- **Sitemaps:** NL-sitemap 3.843 unieke onderdelen (HTTP 200), DE-sitemap 2.388 unieke onderdelen (HTTP 200); ongewijzigd.

**Waarschuwing voor de volgende run:** de productie-API toont 14.556 eBay ACTIVE terwijl het gecommitte archief 12.045 ACTIVE bevat; het verschil (2.511) zijn bestaande offers in de productie-persistent-store die niet in het archief staan. De 14 nieuwe archiefaanbiedingen zijn aantoonbaar toegevoegd en zichtbaar; er zijn geen aanbiedingen verdwenen.

---

## H. Release, CI en tests

- **Branch:** `phase132`; **PR #465** (Fase 132 hoofdwijziging), head `f3e90667d1bd90a1ec6b8fef8239067147f47e75`; **squash-merge** `7d72c80a4f9e7a9ec7d68ae77c46ca622b1d01bd`.
- **CI:** **10/10 groen** (`quality-gate`, `node-contract-tests`, 6× `node-contract-shard`, `browser-e2e`, `trust-audit`).
- **Gerichte tests:** 33/33 geslaagd: `tests/evidence_integrity_hardening.test.js`, `tests/phase109h_production_import.test.js`, `tests/wave6_commercial_and_integrity.test.js`, `tests/phase130_review_evidence_dedupe.test.js`, `tests/phase76g_offer_validation.test.js`; `git diff --check` schoon.
- **Render-deploy:** automatisch vanaf `main`; `/api/version` bevestigt squash `7d72c80a4f9e7a9ec7d68ae77c46ca622b1d01bd` in productie vanaf 23:08:36Z; productieverificatie `overall_passed: true`. De hercontrole op de huidige productie `df66c39abcc64bdb9874734738eb50731b6615c7` (PR #466, Fase 131A) is eveneens geslaagd; de Fase 132-bewijzen staan in `output/phase132/production_verification.json` en `output/phase132/production_verification_release_465.json`.
- **Deze docs-PR:** dit rapport, `output/phase132/report_metrics.json`, `output/phase132/production_verification.json`, `output/phase132/knowledge_sources_inventory.json`, `output/phase132/offline_evidence_audit.json`, `output/phase132/seo_audit.json`, de verificatie-/auditoutput en de bijwerking van `docs/AGENT_COORDINATION.md` en het releaselog. De ruwe kennisbundel (`output/phase132/kb_raw/**`, `output/phase132/kb_bundle/**`) blijft lokaal/untracked en is niet gecommit.

---

## I. Open bewijsproblemen en aanbevolen vervolgstappen

1. **Na de quotumreset (2026-12-21T08:00Z):** eerst live quota meten; daarna `scripts/phase132_ebay_acquisition.mjs --size 120 --reserve 120 --max-calls 3600` starten. De wachtrij bevat 1.014 herstelbare checkpoints (14 open Priority D + 1.000 nieuwe Priority D). Houd de reserve van 120 aan en stop bij 429.
2. **Gericht bewijsherstel:** de 23 ledger-kandidaten met alleen `SHIPPING_NOT_CONFIRMED` eerst met gerichte shipping-/itemverzoeken benaderen; daarna de 321 live REVIEW- en 1.068 ledger-kandidaten met ontbrekende productidentiteit/MPN (maximaal één gericht `getItem` waar nodig). Houd alles wat niet volledig bewezen is op `NEEDS_EVIDENCE`.
3. **NL-first:** de 13 nieuwe NL-aanbiedingen zijn extra opties op bestaande onderdelen; voor nieuwe unieke NL-koopbare onderdelen zijn gerichte DE-only/GSC-kandidaten met bevestigde NL-levering en exacte MPN-matches nodig.
4. **SEO:** eigenaarsbeslissing over het Wave 7-cohortplafond; daarna de 76 inhoudsgeldige onderdelen incrementeel toevoegen. Verzamel gepubliceerde modelfitment voor de 22 onderdelen; de kennisbank alleen levert daarvoor geen bruikbaar bewijs.
5. **Amazon:** wachten op officiële Creators API-toegang of leveranciersfeed; geen nieuwe kansen zonder nieuwe informatie.

**Eindconclusie:** Fase 132 heeft de kennisbank daadwerkelijk benut, 14 extra ACTIVE eBay-alternatieven add-only geactiveerd en productie gevalideerd, en een volledige hervatbare 1.014-onderdeel-wachtrij klaargezet. De grote live groei en nieuwe unieke onderdelen zijn niet gerealiseerd doordat de live Browse-quota met 120 remaining gelijk was aan de verplichte reserve; er is geen enkele gate, quotumregel of bewijsregel versoepeld.
