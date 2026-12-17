# Fase 121 — First Buy-Link Acquisition: Amazon + eBay

**Periode:** 16–17 december 2026 (UTC)  
**Productie:** `https://www.stihldecoder.nl` (Render)  
**Productiecommit:** `d15b0d4b167184895ed9aa1f75a690cfe6c0aa85` (PR #426, gedeployed 2026-12-17T00:13:29.186Z)  
**Repository:** `gel2701/stihl-decoder`, branch `freebuff/phase121`  
**Status:** afgerond; 17 nieuwe eerste directe kooplinks live op productie.

## 0. Uitkomst in één alinea

Alle 250 prioriteitsonderdelen uit de Fase 120-werkvoorraad zijn systematisch verwerkt in 10 begrensde batches van 25 onderdelen. De bestaande eBay-infrastructuur (Browse API, `EbayResumablePartSearch`, `EbayHighVolumeEngine`, `EbayEvidenceRegistry`, checkpoints en `MeasuredOfferImporter`) leverde 18 nieuwe ACCEPT-aanbiedingen voor 17 unieke onderdelen op, naast 59 hergebruikte bestaande NEEDS_EVIDENCE-kandidaten. Die 17 onderdelen zijn add-only geïmporteerd in `data/affiliate/ebay_offers.json` en na deploy live zichtbaar op productie. **Het primaire resultaat is 17 nieuwe eerste directe koopmogelijkheden: unieke koopbare onderdelen 7.546 → 7.563; onderdelen zonder kooplink 10.934 → 10.917.** Amazon.nl en Amazon.de zijn parallel gecontroleerd via de bestaande toegestane archieven; daar zijn 0 nieuwe ASIN's, 0 nieuwe READY-kandidaten en 0 nieuwe ACTIVE-aanbiedingen gevonden. Bestaande ACTIVE-aanbiedingen, affiliate-tags, kill-switches, scheduler, analytics en veiligheidsregels zijn ongewijzigd behouden.

## 1. Verplichte meetpunten

| Meetpunt | Resultaat |
|---|---|
| Prioriteitsonderdelen verwerkt | 250 (A 2, B 0, C 248; 10 batches van max. 25) |
| eBay API-verzoeken | 1.500 Browse-calls (10 × 150; 6 calls per onderdeel) |
| eBay-quotum resterend | 3.070 (voor 4.630; reset 2026-12-17T08:00:00Z) |
| Bestaande eBay-kandidaten hergebruikt | 59 bestaande NEEDS_EVIDENCE-kandidaten (0 daarvan werd ACTIVE) |
| Nieuwe eBay-productkandidaten | 18 ACCEPT-aanbiedingen voor 17 unieke onderdelen; daarnaast 63 REVIEW, 3 REJECT, 161 LISTINGS_FILTERED_OUT, 6 NO_LISTING_FOUND |
| Nieuwe Amazon-ASIN's | 0 |
| Kandidaten met aangevuld bewijs | 18 nieuwe eBay-aanbiedingen / 17 unieke onderdelen met volledig bewijs; 0 bestaande NEEDS_EVIDENCE-kandidaten kregen aanvullend bewijs |
| Nieuwe READY eBay | 18 aanbiedingen / 17 unieke onderdelen |
| Nieuwe READY Amazon | 0 |
| Nieuwe ACTIVE eBay | 18 aanbiedingen / 17 unieke onderdelen (archief 11.070 → 11.087 ACTIVE; NL 7.057 → 7.073, DE 4.013 → 4.014) |
| Nieuwe ACTIVE Amazon.nl | 0 |
| Nieuwe ACTIVE Amazon.de | 0 |
| Nieuwe unieke eBay-onderdelen | 17 |
| Nieuwe unieke Amazon-onderdelen | 0 |
| **Nieuwe eerste directe koopmogelijkheden** | **17** |
| Extra GSC-modeldekking | 17 nieuwe kooplinks over 12 modelfamilies: BR 600 5; FS 80 2; 017, BG 86, BR 550, FS 100, FS 36, KM 111, MS 150, MS 170, MS 210, MS 340 elk 1 (zie §5) |
| Nieuwe bereikbare directe kooplinks | 17 (alle 17 onderdeelpagina's HTTP 200 met het juiste eBay-item en `campid=5339245312`) |
| Totaal Amazon ACTIVE | 3.600 (Amazon.nl 1.638 / Amazon.de 1.962; ongewijzigd) |
| Totaal eBay ACTIVE | 13.671 (was 13.654; +17) |
| Unieke koopbare onderdelen totaal | 7.563 (was 7.546; Amazon 2.180 + eBay 6.090) |
| Onderdelen zonder kooplink resterend | 10.917 (was 10.934; 18.480 canonieke onderdelen) |
| API-blokkades | Geen blokkade tijdens de run: quotum 3.070 resterend. Amazon-bronnen zonder nieuwe data: Creators API `MISSING_ENV`, SiteStripe/leveranciersfeed/EXISTING_LINKS niet geconfigureerd, STIHL-kennisbank niet gemount, geen live GSC API; geen ongeautoriseerde scraping gebruikt |
| Scheduler operationeel | Ja; bestaande scheduler, automatische-activatie-uit en kill-switches ongewijzigd behouden |
| CI-status | Groen: run `49938154564`, 10/10 jobs succesvol (`quality-gate`, 6/6 contractshards, `node-contract-tests`, `trust-audit`, `browser-e2e`) |
| PR-nummer | #426 (code, archief, tests en machineleesbare resultaten); dit rapport volgt in een aparte docs-PR |
| Productiecommit | `d15b0d4b167184895ed9aa1f75a690cfe6c0aa85` (gedeployed 2026-12-17T00:13:29.186Z) |

## 2. Nulmeting en productiecontrole

| Moment | Amazon ACTIVE | NL / DE | Unieke Amazon-onderdelen | eBay ACTIVE | Unieke eBay-onderdelen | Unieke koopbare onderdelen | Zonder kooplink |
|---|---:|---|---:|---:|---:|---:|---:|
| Voor (productiecommit `e501e46`) | 3.600 | 1.638 / 1.962 | 2.180 | 13.654 | 6.073 | 7.546 | 10.934 |
| Na deploy `d15b0d4` (00:13Z) | **3.600** | **1.638 / 1.962** | **2.180** | **13.671** | **6.090** | **7.563** | **10.917** |

- Productie `/api/version`: commit `d15b0d4b167184895ed9aa1f75a690cfe6c0aa85`, gedeployed 2026-12-17T00:13:29.186Z.
- Productie buyable-snapshot (00:13:41Z): 7.563 unieke koopbare onderdelen; NL 7.563, DE 3.756 (was 3.755; +1 door de EBAY_DE-aanbieding met NL-levering).
- `active_offers_total` 17.271: Amazon 3.600 + eBay 13.671. `amazon_registry_offers_count` 3.579, `amazon_overlay_offers_count` 154 (ongewijzigd).
- Bestaande ACTIVE-aanbiedingen zijn behouden: archief `updated: 0`, `added: 17`, `verified: true`; productie bevat alle 17 nieuwe onderdelen naast de bestaande dekking.

### 2.1 Live paginacontrole

| Controle | HTTP | Resultaat |
|---|---:|---|
| 17 × `/onderdeelnummer/<part>/` | 200 | Alle 17 bevatten het juiste eBay-item-ID, de eBay-productlink en `campid=5339245312` |
| `11309671500` (EBAY_DE, NL-levering) | 200 | NL-pagina toont de eBay.de-kooplink; DE-pagina `/de/ersatzteil/11309671500/` is HTTP 200 maar toont geen DE-kooplink omdat `ships_to_de=false` (alleen NL-levering bevestigd) |
| Modelpagina `/bladblazers/br-600/onderdelen/` | 200 | `41801202600` met item `336945216608` en campagne aanwezig |
| Zoekresultaat `/onderdelen/?q=41801202600` | 200 | Directe eBay-koopoptie met item en campagne aanwezig |

Volledige controlegegevens: `output/phase121/production_check.json`.

## 3. eBay-acquisitie

### 3.1 Quotum en checkpoints

- Voor de run: 4.630 Browse-calls resterend; reset 2026-12-17T08:00:00Z.
- 10 batches × 25 onderdelen × 6 calls = 1.500 Browse-calls; na de run 3.070 resterend.
- Alle 250 per-onderdeel checkpoints in `output/phase121/checkpoints/` zijn `complete: true`; geen `UNFINISHED`.
- Bestaande NEEDS_EVIDENCE-kandidaten zijn eerst zonder API-calls opnieuw geëvalueerd: 59 kandidaten, 0 ACTIVE.
- Geen versoepeling van bestaande regels: `PART_NUMBER_MISMATCH`, `CONFLICTING_MPN`, `PRODUCT_TYPE_CONFLICT`, `BUNDLE_OR_KIT`, `SHIPPING_NOT_CONFIRMED` en `CAMPAIGN_ID_MISMATCH` blijven blokkeren. Onbekende NL-levering blijft `REVIEW`/`NEEDS_EVIDENCE`; bewezen fout wordt `REJECT`.

### 3.2 Uitkomsten per onderdeel

| Uitkomst | Onderdelen |
|---|---:|
| ACCEPT (nieuwe ACTIVE-aanbieding) | 17 |
| REVIEW (NEEDS_EVIDENCE) | 63 |
| REJECT | 3 |
| LISTINGS_FILTERED_OUT | 161 |
| NO_LISTING_FOUND | 6 |
| **Totaal** | **250** |

Verdeling naar GSC-categorie: A 2 onderdelen (beide LISTINGS_FILTERED_OUT); C 248 onderdelen (17 ACCEPT, 63 REVIEW, 3 REJECT, 159 LISTINGS_FILTERED_OUT, 6 NO_LISTING_FOUND).

### 3.3 Nieuwe eerste kooplinks (17)

| Onderdeel | Marketplace | eBay-item-ID | Bron | Bewijsstatus | Activering | Eerste kooplink | Productiecontrole | Prioriteit |
|---|---|---|---|---|---|---|---|---|
| `11309671500` | EBAY_DE | `v1|900129977976|0` | PHASE121_EBAY_SEARCH | ACCEPT (EXACT_MPN) | ACTIVE | Ja | HTTP 200, item + campagne | C, rang 3, 3 zoeklinkkliks, familie 017 |
| `41371958200` | EBAY_NL | `v1|287650264846|0` | PHASE121_EBAY_SEARCH | ACCEPT (EXACT_PART_NUMBER_WITH_CORROBORATION) | ACTIVE | Ja | HTTP 200, item + campagne | C, rang 17, 1 klik, familie MS 210 |
| `41801202600` | EBAY_NL | `v1|336945216608|0` | PHASE121_EBAY_SEARCH | ACCEPT (EXACT_MPN) | ACTIVE | Ja | HTTP 200, item + campagne | C, rang 34, 1 klik, familie BR 600 |
| `90223461070` | EBAY_NL | `v1|155796668893|0` | PHASE121_EBAY_SEARCH | ACCEPT (EXACT_PART_NUMBER_WITH_CORROBORATION) | ACTIVE | Ja | HTTP 200, item + campagne | C, rang 47, 1 klik, familie BR 600 |
| `41401226200` | EBAY_NL | `v1|156558204297|0` | PHASE121_EBAY_SEARCH | ACCEPT (EXACT_PART_NUMBER_WITH_CORROBORATION) | ACTIVE | Ja | HTTP 200, item + campagne | C, rang 52, 1 klik, familie BG 86 |
| `90754783012` | EBAY_NL | `v1|155805827454|0` | PHASE121_EBAY_SEARCH | ACCEPT (EXACT_PART_NUMBER_WITH_CORROBORATION) | ACTIVE | Ja | HTTP 200, item + campagne | C, rang 60, 1 klik, familie MS 170 |
| `90073191130` | EBAY_NL | `v1|155818039811|0` | PHASE121_EBAY_SEARCH | ACCEPT (EXACT_PART_NUMBER_WITH_CORROBORATION) | ACTIVE | Ja | HTTP 200, item + campagne | C, rang 77, 1 klik, familie FS 80 |
| `41281212900` | EBAY_NL | `v1|155797120584|0` | PHASE121_EBAY_SEARCH | ACCEPT (EXACT_PART_NUMBER_WITH_CORROBORATION) | ACTIVE | Ja | HTTP 200, item + campagne | C, rang 81, 1 klik, familie FS 100 |
| `42423532600` | EBAY_NL | `v1|276198616857|0` | PHASE121_EBAY_SEARCH | ACCEPT (EXACT_MPN) | ACTIVE | Ja | HTTP 200, item + campagne | C, rang 86, 1 klik, familie MS 150 |
| `41804058000` | EBAY_NL | `v1|187520149755|0` | PHASE121_EBAY_SEARCH | ACCEPT (EXACT_MPN) | ACTIVE | Ja | HTTP 200, item + campagne | C, rang 99, 1 klik, familie KM 111 |
| `11251201607` | EBAY_NL | `v1|234892131344|0` | PHASE121_EBAY_SEARCH | ACCEPT (EXACT_MPN) | ACTIVE | Ja | HTTP 200, item + campagne | C, rang 104, 1 klik, familie MS 340 |
| `42821400603` | EBAY_NL | `v1|287781575760|0` | PHASE121_EBAY_SEARCH | ACCEPT (EXACT_MPN) | ACTIVE | Ja | HTTP 200, item + campagne | C, rang 114, 1 klik, familie BR 600 |
| `41281824201` | EBAY_NL | `v1|166531215215|0` | PHASE121_EBAY_SEARCH | ACCEPT (EXACT_PART_NUMBER_WITH_CORROBORATION) | ACTIVE | Ja | HTTP 200, item + campagne | C, rang 144, 1 klik, familie FS 80 |
| `41307912000` | EBAY_NL | `v1|198682802676|0` | PHASE121_EBAY_SEARCH | ACCEPT (EXACT_PART_NUMBER_WITH_CORROBORATION) | ACTIVE | Ja | HTTP 200, item + campagne | C, rang 164, 1 klik, familie FS 36 |
| `42829671502` | EBAY_NL | `v1|352638681756|0` | PHASE121_EBAY_SEARCH | ACCEPT (EXACT_MPN) | ACTIVE | Ja | HTTP 200, item + campagne | C, rang 168, 1 klik, familie BR 550 |
| `42823500406` | EBAY_NL | `v1|286918341707|0` | PHASE121_EBAY_SEARCH | ACCEPT (EXACT_PART_NUMBER_WITH_CORROBORATION) | ACTIVE | Ja | HTTP 200, item + campagne | C, rang 244, 1 klik, familie BR 600 |
| `42827608101` | EBAY_NL | `v1|277953591079|0` | PHASE121_EBAY_SEARCH | ACCEPT (EXACT_MPN) | ACTIVE | Ja | HTTP 200, item + campagne | C, rang 250, 1 klik, familie BR 600 |

Alle 17 aanbiedingen hebben `ships_to_nl: true`, `shipping_status: SHIPS_TO_NL_CONFIRMED`, een geldige HTTPS eBay-affiliate-URL en exact `campid=5339245312`. De 18e ACCEPT-aanbieding (`41281212900`, item `v1|166365801423|0`) is niet als tweede kooplink geïmporteerd: één eerste kooplink per onderdeel voorkomt dubbele telling.

## 4. Amazon.nl en Amazon.de parallel

| Bron | Gecontroleerd | Uitkomst |
|---|---|---|
| Fase 117 archiefkandidaten voor werkvoorraad | 3 kandidaten: `42410074100` (B0FBMFKFCQ, amazon.nl), `41340343003` (B0H5MN3CQF, amazon.de), `11484007100` (B0CG6QR5HM, amazon.nl) | Alle 3 `NEEDS_EVIDENCE`: `TITLE_MISSING_PART_NUMBER_BODY_MENTIONS_PART` of `BRAND_NOT_VERIFIABLE`; 0 READY, 0 ACTIVE |
| `verified_amazon_registry.json` voor werkvoorraad | 2 bestaande SUSPENDED-vermeldingen: `42410074100` (B09R1T61KL, amazon.nl) en `42820071020` (B08F9ML33K, amazon.nl) | Beide SUSPENDED wegens HTTP 404 in Fase 86; geen nieuwe bron om te heractiveren; 0 nieuwe ASIN's |
| DE11/DE12/DE13/DE14 archieven | 0 treffers op de 250 werkvoorraadonderdelen | Geen nieuwe Amazon-kandidaat |
| Creators API / SiteStripe / leveranciersfeed / EXISTING_LINKS | Niet geconfigureerd of `MISSING_ENV` | Geen nieuwe ASIN's; geen scraping gebruikt |
| STIHL-kennisbank | Niet gemount | Geen nieuwe productidentiteit |

Route A/B/C en Two-Gate zijn ongewijzigd. Route B (`AMAZON_LISTING_COMPATIBLE`) blijft werken zonder verplicht extern ASIN-document; bestaande ACTIVE Amazon-aanbiedingen (3.600) zijn niet opnieuw geopend of gedegradeerd.

## 5. Extra GSC-modeldekking

De 17 nieuwe kooplinks liggen op werkvoorraadonderdelen met GSC-categorie C (familiecontext, geen per-onderdeel GSC-vertoningen). Extra dekking per gemeten modelfamilie:

| Modelfamilie | GSC-vertoningen | GSC-klikken | Nieuwe eerste kooplinks |
|---|---:|---:|---:|
| BR 600 | 89 | 0 | 5 |
| FS 80 | 18 | 0 | 2 |
| 017 | 2 | 0 | 1 |
| BG 86 | 52 | 1 | 1 |
| BR 550 | 1 | 0 | 1 |
| FS 100 | 11 | 0 | 1 |
| FS 36 | 1 | 0 | 1 |
| KM 111 | 1 | 0 | 1 |
| MS 150 | 3 | 0 | 1 |
| MS 170 | 22 | 0 | 1 |
| MS 210 | 126 | 1 | 1 |
| MS 340 | 2 | 0 | 1 |
| **Totaal** | — | — | **17** |

## 6. Tests en release

- Nieuwe regressiesuite: `tests/phase121_first_buy_link_acquisition.test.js` (8 tests): archief/17 eerste kooplinks, bestaande ACTIVE behouden, P0/P1-prioriteit en geen dubbele telling, exacte onderdeelnummermatching, verkeerde categorie, tegenstrijdige MPN, kit/multipack, NL-levering, campagne, Amazon Route B zonder extern ASIN-document, affiliate-tags, marketplace, quota/checkpoint, boot reconciliation, analytics en kill-switches.
- `npm run test:gate`: groen (7/7 quality-gate tests, cross-manifest 0 overtredingen).
- Gerichte bestaande tests: 59/59 groen (`phase120`, `phase116`, `phase76c`, `phase96`, `phase109c`, `phase118`, `phase121`).
- CI run `49938154564`: 10/10 jobs succesvol.
- PR #426 squash-merged als `d15b0d4b167184895ed9aa1f75a690cfe6c0aa85`; Render deploy 2026-12-17T00:13:29.186Z.
- Productiecontrole: 17/17 nieuwe onderdeelpagina's HTTP 200 met directe eBay-link en campagne; modelpagina en zoekresultaat gecontroleerd; bestaande ACTIVE en analytics ongewijzigd.

## 7. Machineleesbare resultaten

- `output/phase121/phase121_results.json`: samenvatting, 250 werkvoorraadonderdelen met per kandidaat onderdeelnummer, marketplace, item-ID/ASIN, bron, bewijsstatus, activeringsstatus, blokkerende reden, eerste-kooplink-indicator, productiecontrole en GSC/klikprioriteit; 17 geïmporteerde aanbiedingen; 5 Amazon-kandidaten; modeldekking.
- `output/phase121/production_check.json`: productiecommit, buyable-snapshot en 17 live paginacontroles.
- `output/phase121/ebay_import_receipt.json`: add-only importbewijs (11.070 → 11.087 ACTIVE, 17 toegevoegd, 0 bijgewerkt, geverifieerd).
- `output/phase121/batches/batch_01.json` t/m `batch_10.json`: per batch quota, calls en onderdeelresultaten.
- `output/phase121/checkpoints/`: 250 complete hervatbare checkpoints.
- `output/phase121/run_store.json`: 18 ACCEPT-aanbiedingen uit de run.
