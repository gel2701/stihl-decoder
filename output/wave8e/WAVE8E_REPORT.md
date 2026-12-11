# Wave 8E — Maximum Commercial Scaling & Evidence Recovery

**Status 2026-12-11 11:00 UTC:** de commerciële run is uitgevoerd na de
quotumreset. Vijf modelgerichte batches, één live Evidence Recovery-pass.
**401 nieuwe eerste kooplinks** uit 4.261 Browse-calls. Niets versoepeld:
Two-Gate, HistoricalMismatches, verzendbewijs, marketplace-publicatie en de
ACTIVE-store zijn ongewijzigd.

## 1. Uitgangssituatie (productie, gemeten 08:10:02Z)

| Meting | Waarde |
| :--- | ---: |
| Unieke koopbare onderdelen | **6.706** |
| eBay ACTIVE-aanbiedingen | **11.424** |
| eBay-onderdelen met een aanbieding | **4.958** |
| Amazon ACTIVE-aanbiedingen | **3.446** |
| Eerste kooplinks Wave 8D | 94 |
| Browse-calls Wave 8D | 490 (5,21 per link) |
| NEEDS_EVIDENCE-kandidaten Wave 8D | 299 |

## 2. Persistent bewijsregister (prioriteit 1)

Nieuw: `src/affiliate/NeedsEvidenceLedger.js`.

Iedere REVIEW-uitkomst van de bestaande evaluator wordt bewaard, nooit
gepubliceerd. Per kandidaat staan vast:

- canoniek onderdeelnummer, marketplace, listing-ID (ASIN-veld gereserveerd),
- producttitel en modelcompatibiliteit,
- aanwezige en ontbrekende bewijsgegevens,
- exacte blokkeringsreden en reason codes,
- leveringsclassificatie per publiek (NL / DE / onbekend),
- een compacte raw-item-snapshot (prijs, verzendopties, aspecten, affiliate-URL),
- oorspronkelijke bewijsdatum, laatste beoordelingsdatum, zoekbron,
- herstelstatus (`OPEN`, `RECOVERED`, `REJECTED`, `STALE`) en pogingen.

Opslag:

- lokaal/gecommit: `data/affiliate/needs_evidence_candidates.json`,
- productie: `NEEDS_EVIDENCE_LEDGER_PATH`, anders `<persistent>/affiliate/needs_evidence_candidates.json`,
- boot: `reconcileNeedsEvidenceLedgerFromArchive()` in `src/affiliate/EbayStoreBootstrap.js`
  voegt gecommitte kandidaten toe aan de persistente ledger. Het voegt alleen toe,
  overschrijft niets en raakt de offer-store niet aan.

De ledger is uitsluitend bewijs. Een rij kan alleen ACTIVE worden via
`EbayHighVolumeEngine.evaluateOffer()` met `decision: ACCEPT`.

**Stand na de run:** 653 kandidaten vastgelegd, waarvan 619 `OPEN`, 34
`RECOVERED` (later alsnog geactiveerd door de sweep) en 0 `REJECTED`.

## 3. Herstel van de 299 Wave 8D-kandidaten

**Uitkomst: 0 van 299 terug te halen.** Dat is geen aanname maar een
bestandscontrole:

| Bron | Bewijs | Uitkomst |
| :--- | :--- | :--- |
| `output/wave8d/run_wave8d_01_*.json` | alleen `needs_evidence_seen: 230` | geen kandidaatrijen |
| `output/wave8d/run_wave8d_02_*.json` | alleen `needs_evidence_seen` | geen kandidaatrijen |
| `output/wave8d/run_01.log`, `run_02.log` | alleen het eind-JSON | geen kandidaatrijen |
| `data/affiliate/ebay_evidence_registry.json` | bijgewerkt 2026-12-10T20:12Z, vóór de run | bevat de 299 niet |
| `data/affiliate/ebay_offers.json` | bewaart alleen ACCEPT/ACTIVE | bevat de 299 niet |
| `output/phase101/PHASE101_CHECKPOINTS.json` | 3.600 oudere `needs_evidence_offers` | andere fase, geen Wave 8D-data |

De runner telde REVIEW alleen en gooide de rijen weg. Dat is structureel
opgelost: dezelfde runner schrijft elke kandidaat direct weg, inclusief de
snapshot die nodig is om hem zonder nieuwe zoekcall opnieuw te beoordelen.

## 4. Live Evidence Recovery-pass (gemeten)

`EBAY_ENABLED=true node scripts/wave8e_evidence_recovery.mjs --live --max-get-items 780 --batch-id wave8e_recovery_01`

| Meting | Waarde |
| :--- | ---: |
| Onderzochte kandidaten | 212 |
| `getItem`-calls (budget 780) | 115 |
| Geactiveerd | **0** |
| Nog geblokkeerd | 212 |
| Blokkering | `SHIPPING_NOT_CONFIRMED` (212 van 212) |
| Afgewezen | 0 |
| Ledger voor/na | open 212 / open 212 |

De kandidaten missen geen listing-MPN meer, maar **NL-leveringsbewijs**. Dat
bewijs is er niet, dus ze blijven `NEEDS_EVIDENCE`. Fail-closed, geen
versoepeling. Verdere `getItem`-calls leveren voor deze groep niets op en zijn
daarom niet meer gedaan.

## 5. MODEL_SWEEP 8E (gemeten)

De bewezen Wave 8D-runner is uitgebreid, niet vervangen. Elke kandidaat gaat nog
steeds door `EbayHighVolumeEngine.evaluateOffer()`.

Nieuwe, kleine toevoeging in deze run: pagina 1 (`offset 0`) van
`STIHL <model>` wordt meegenomen voor modellen die geen eerdere wave op pagina 1
las. Eenheid die al in de dekkingsledger staat, wordt nooit betaald.

| Batch | Calls | Nieuwe eerste links | Calls/link | Stopreden |
| :--- | ---: | ---: | ---: | :--- |
| `wave8e_01` | 1.053 | 176 | 5,98 | `YIELD_STALL` |
| `wave8e_02` | 278 | 24 | 11,58 | dekking uitgeput |
| `wave8e_03` | 1.332 | 136 | 9,79 | dekking uitgeput |
| `wave8e_04` | 969 | 50 | 19,38 | `YIELD_STALL` |
| `wave8e_05` | 629 | 15 | 41,93 | dekking uitgeput |
| **Totaal** | **4.261** | **401** | **10,63** | |

Overige totalen: 322.912 listings gezien, 3.135 kandidaten, 1.916
`getItem`-verrijkingen, 684 bewezen afwijzingen.

### Opbrengst per prioriteitsmodel

| Model | Calls | Nieuwe eerste links | Calls/link |
| :--- | ---: | ---: | ---: |
| HS 46 | 28 | 12 | 2,33 |
| MS 150 | 36 | 10 | 3,60 |
| TS 760 | 23 | 10 | 2,30 |
| TS 460 | 24 | 6 | 4,00 |
| SR 450 | 23 | 5 | 4,60 |
| HS 56 | 31 | 5 | 6,20 |
| BT 360 | 9 | 1 | 9,00 |
| MM 55 | 11 | 1 | 11,00 |
| SR 320 | 10 | 1 | 10,00 |
| MS 151 | 19 | 0 | — |

Beste modellen over alle batches: MS 500i (16 links), HS 46 (12), MSE 220 (11),
MS 150 (10), TS 760 (10), BR 340 (9), BT 45 (9), HSA 56 (9). 138 van 348
bezochte modellen leverden minstens één link.

Waarom de opbrengst per call daalt: pagina 1 en de diepe pagina's van de
sterkste modellen waren na batch 1–3 betaald. Daarna blijven alleen modellen
over met een kleine voorraad of zonder passende OEM-nummers. De runner stopt
dan zelf (`YIELD_STALL`) in plaats van quotum te verbranden.

## 6. Dynamische quotumverdeling

Instelbaar met `--evidence-share` (standaard 0,20) en `--variant-share`
(standaard 0,05). De runner meet per batch wat werkelijk is gebruikt.

| Slice | Aandeel | Werkelijk gebruikt |
| :--- | ---: | :--- |
| MODEL_SWEEP | 75% | hoofdslice van alle vijf batches |
| Evidence Recovery | 20% | 1.916 verrijkingen + 115 losse `getItem`-calls |
| Nieuwe varianten | 5% | `Ersatzteil`-varianten, gemeten 0–1 link per batch |

De `Ersatzteil`-variant op NL leverde 0 kandidaten in 154 calls. Die variant is
niet verder betaald. Geen quotum om het verbruik.

## 7. Duitse marketplace

- eBay.de blijft een commercieel kanaal; publicatievoorwaarden zijn ongewijzigd.
- De ledger legt per kandidaat vast: `delivery.nl`, `delivery.de`,
  `audiences` en `marketplace_audience`. Onbekend blijft onbekend.
- Een listing die alleen naar Duitsland levert wordt niet voor Nederlandse
  bezoekers gepubliceerd. Alleen een bewezen NL-levering activeert.
- DE droeg in deze run bij: pagina 1 DE 5 links, diepe DE-pagina's 3 links.
  DE-offers in de store: 2.573 van 9.101.
- Amazon.de: geen infrastructuurwerk; Creators-referenties ontbreken nog.

## 8. Quotum (gemeten)

| Veld | Waarde |
| :--- | ---: |
| Bron | eBay Developer Analytics API |
| `remaining` bij start | 5.000 |
| `remaining` na alle runs | **1.950** |
| Verbruikt totaal | 3.050 |
| `reset` | `2026-12-12T08:00:00.000Z` |
| `buy.browse.item.bulk` | 5.000 (geen zoekresource) |

1.950 calls blijven ongebruikt: de dekkingsledger is uitgeput en de resterende
modellen leveren geen kooplink meer op. Dat is een bewuste stop, geen fout.

## 9. Store en productie

| Meting | Voor | Na |
| :--- | ---: | ---: |
| ACTIVE-aanbiedingen in store | 8.700 | **9.101** |
| waarvan EBAY_NL | — | 6.528 |
| waarvan EBAY_DE | — | 2.573 |
| Nieuwe eerste kooplinks | — | **401** |
| Ledger-kandidaten | 0 | 653 |

De store is gecommit naar `data/affiliate/ebay_offers.json`. Productie leest
de persistente store en vult die bij boot aan met het archief
(`reconcileEbayProductionStore`, alleen toevoegen). De productiemeting na deploy
staat in sectie 11.

## 10. Milestones

| Doel | Voor | Na deploy | Gehaald |
| :--- | ---: | ---: | :--- |
| 7.000 koopbare onderdelen | 6.706 | 7.107 | **ja** |
| 7.500 koopbare onderdelen | 6.706 | 7.107 | nee (393 te kort) |
| 12.000 eBay ACTIVE-aanbiedingen | 11.424 | 11.825 | nee (175 te kort) |
| < 10 calls per eerste link | 5,21 | 10,63 totaal, 5,98 in batch 1 | nee |

De doelen zijn niet versoepeld en niet gehaald met kunstgrepen. Wat niet kon,
is als niet-gehaald gerapporteerd. De meting staat in sectie 11.

## 11. Productiemeting na deploy (gemeten 2026-12-11T09:23:00Z)

Bron: `https://www.stihldecoder.nl/api/database-monitor/buyable-parts.json`.

| Meting | Voor | Na | Verschil |
| :--- | ---: | ---: | ---: |
| Unieke koopbare onderdelen | 6.706 | **7.107** | +401 |
| eBay-onderdelen met een aanbieding | 4.958 | **5.359** | +401 |
| eBay ACTIVE-aanbiedingen | 11.424 | **11.825** | +401 |
| Amazon ACTIVE-aanbiedingen | 3.446 | 3.446 | 0 |

Alle 401 nieuwe eerste links uit de store zijn in productie koopbaar geworden.
Steekproef: `/onderdeelnummer/42037109102/`, `/onderdeelnummer/42447163700/`
en `/onderdeelnummer/42441402808/` geven HTTP 200 met eBay-kooplink.

| Doel | Stand | Gehaald |
| :--- | ---: | :--- |
| 7.000 koopbare onderdelen | 7.107 | **ja** |
| 7.500 koopbare onderdelen | 7.107 | nee (393 te kort) |
| 12.000 eBay ACTIVE-aanbiedingen | 11.825 | nee (175 te kort) |
| < 10 calls per eerste link | 10,63 | nee (5,98 in batch 1) |

## 12. Testbewijs

| Check | Uitkomst |
| :--- | :--- |
| `node --check` op alle gewijzigde bestanden | groen |
| `node tests/wave8e_needs_evidence_ledger.test.js` | groen |
| `node tests/phase96_ebay_store_bootstrap.test.js` | groen |
| `npm run test:gate` | groen |
| `git diff --check` | groen |

## 13. Review-bevindingen (eerder opgelost)

1. `--no-publish` markeerde een ACCEPT als `RECOVERED`. Nu blijft zo'n kandidaat
   `OPEN` met `ACCEPT_PENDING_PUBLISH`.
2. De runner gaf na een `getItem`-verrijking het oude summary-object aan de
   ledger. Nu wordt het verrijkte item opgeslagen.
3. Een uitgestelde variant schreef `deferred_variant_budget` in de
   dekkingsledger. Nu blijft zo'n eenheid opnieuw inzetbaar.

## 14. Grenzen van deze meting

- 401 nieuwe eerste links zijn gemeten in de store, niet in productie. De
  productiecijfers komen uit de live endpoint na deploy.
- De 212 open kandidaten zijn niet te activeren zonder NL-leveringsbewijs. Dat
  bewijs is niet verzonnen.
- De `Ersatzteil`-variant werkt niet op NL; die route is gestopt.
- Amazon is ongewijzigd; Creators-toegang ontbreekt.
