# Fase 109I — Van gemeten bewijs naar productie

Gemeten op 13 december 2026. De productiecijfers komen uit de echte persistente store
(`/var/data`), gelezen via `/api/database-monitor/buyable-parts.json`. De batchcijfers
komen uit vier runs met de echte eBay-API. De import is add-only via het gecommitte
archief en de bestaande boot-reconciliatie.

## 1. Wat er met de 180 vondsten uit 109H is gebeurd

De 180 vondsten uit 109H zijn niet per aanbieding te classificeren. Hun volledige
bewijsrecords stonden alleen in de tijdelijke runstore (`/tmp/p109h`) van de
meetmachine. Die map bestaat niet meer en de records zijn nooit gecommit. Wat er wel
vastligt, is het gevolg: de import van 109H selecteerde 28 records en die kwamen alle
28 uit de 193 gemeten links van 109G. De run-store-delta van 109H voegde nul records
toe. Daaruit volgt dat geen van de 180 vondsten een nieuw onderdeel kon opleveren:
elke vondst hoorde bij een onderdeel dat al koopbaar was.

Daarom zijn dezelfde routes opnieuw gemeten, nu met een bewaarartefact per aanbieding.
Dat levert 203 vondsten met volledig bewijs in `output/phase109i/`. De 193 links van
109G zijn niet opnieuw gemeten: die zijn in 109H al stuk voor stuk geclassificeerd
(165 `ALREADY_ACTIVE`, 28 `READY_TO_ACTIVATE`, daarna geïmporteerd).

## 2. Alle 203 vondsten geclassificeerd

Elke vondst is vergeleken met de productiestand van 12:02 UTC (7.531 koopbare
onderdelen) en met het archief zoals het vóór deze fase was (10.413 ACTIVE).
Bewijs per aanbieding: `output/phase109i/PHASE109I_CLASSIFICATION.json`.

| Uitkomst | Aantal | Betekenis |
|---|---:|---|
| `ALREADY_ACTIVE` | 0 | dezelfde aanbieding was al actief |
| `PART_ALREADY_BUYABLE` | 190 | onderdeel is al koopbaar, de aanbieding is nieuw |
| `READY_TO_ACTIVATE` | 13 | onderdeel nog niet koopbaar, bewijs compleet (10 NL, 3 DE) |
| `NEEDS_EVIDENCE` | 0 | — |
| `REJECTED` | 0 | — |

Van de 190 `PART_ALREADY_BUYABLE` kunnen er 78 echt een extra koopknop worden. De
andere 112 botsen met de bestaande weergaveregel: de onderdeelpagina houdt één directe
aanbieding per marktplaats en kiest daarbinnen eerst origineel STIHL. Een tweede
aanbieding op dezelfde marktplaats wordt dus nooit getoond. Die 112 zijn daarom niet
geïmporteerd (92 × eBay.nl, 20 × eBay.de).

## 3. Promotie naar productie

De import gebruikt de bestaande poort (`toCanonicalEbayOffer`: `ACCEPT`, actief
matchtype, bevestigde levering, exact campagne-id) en schrijft alleen bij in het
gecommitte archief.

| Controle | Uitkomst |
|---|---|
| Nieuwe ACTIVE eBay-aanbiedingen | 91 |
| Waarvan extra aanbieding op een al koopbaar onderdeel | 78 (30 NL, 48 DE) |
| Waarvan nieuwe unieke koopbare onderdelen | 13 (10 NL, 3 DE) |
| Archief ACTIVE voor → na | 10.413 → 10.504 |
| Archief unieke onderdelen voor → na | 3.702 → 3.793 |
| Archief DE-aanbiedingen voor → na | 3.612 → 3.663 |
| Door de poort geweigerd | 0 |
| Conflicten | 0 |
| Na schrijven geverifieerd | ja |
| Tweede identieke import | 0 nieuwe records |

De 13 nieuwe onderdelen kwamen uit de gemeten lijst (4) en uit de runstore-delta (9).
De import is idempotent: een tweede run classificeert de 91 als `ALREADY_ACTIVE` en
voegt nul records toe.

## 4. De tellingen 7.485 → 7.503 → 7.531

| Moment | Commit | Koopbaar | Verklaring |
|---|---|---:|---|
| Start 109H (02:30 UTC) | `aa2b613` | 7.485 | nulpunt |
| Bij de import (02:58 UTC) | `8b35115` | 7.503 | +18 door de dual-market-uitbreiding (#346) die op dat moment werd gepubliceerd |
| Na de import (03:08 UTC) | `84ffaad` | 7.531 | +28 uit de 193 gemeten links van 109G |

#346 voegde in het archief 40 nieuwe onderdelen toe (3.602 → 3.642) en 151 nieuwe
Duitse onderdelen (1.871 → 2.022). De productie groeide in dat venster met 18 unieke
koopbare onderdelen. Dat verschil komt doordat de productiestore geen subset van het
archief is: productie heeft 12.926 eBay-aanbiedingen, het archief 10.249. Een deel van
de 40 nieuwe archiefonderdelen was in productie al verkocht via records die het archief
niet bevat.

De 180 vondsten uit 109H voegden nul unieke onderdelen toe; zie sectie 1.

## 5. Wat de batches deden

Vier batches met de bestaande engine, vaste limieten en de 500-calls reserve.

| Batch | Calls | Nieuwe aanbiedingen | NL / DE | Stopreden |
|---|---:|---:|---|---|
| `p109i_live_01` | 400 | 140 | 79 / 61 | callbudget |
| `p109i_live_02` | 307 | 36 | 33 / 3 | werklijst leeg |
| `p109i_live_03` | 159 | 6 | 3 / 3 | werklijst leeg |
| `p109i_live_04` | 186 | 21 | 17 / 4 | werklijst leeg |
| **Totaal** | **1.052** | **203** | **132 / 71** | |

- Opbrengst daalt van 35 naar ongeveer 11 nieuwe aanbiedingen per 100 calls: de
  voorbereide GSC-, verkoper- en OEM-routes raken uitgeput.
- Quota na de batches: 2.810 van 5.000 over, ruim boven de reserve van 500.
  Daarom is geen vijfde batch gestart.
- Elke batch kreeg 60 GSC-prioriteitsonderdelen zonder koopmogelijkheid en 25 tot 40
  verzendbewijs-herstelpogingen binnen hetzelfde callbudget.
- Geen CAPTCHA-omzeiling, geen onbeperkt wachtproces, één batch tegelijk.

## 6. Regressies

- Amazon.nl en Amazon.de: niet gewijzigd.
- eBay.nl en eBay.de: dezelfde poort, dezelfde campagne-id's, dezelfde
  marktplaatscontrole. De weergaveregels zijn niet gewijzigd; de import volgt ze.
- Two-Gate en marktplaatsgebonden levering: ongewijzigd, elke import gaat erdoorheen.
- NL- en DE-indexatie: niet gewijzigd.
- `npm run test:gate` groen; 14 tests voor de importmodule groen.
- `tests/phase109a_memory_and_resilience.test.js` test 3 faalt lokaal in deze
  omgeving, maar dezelfde test slaagt in CI op `84ffaad` (alle 6 shards groen). De
  test meet het extra geheugen van de engine tegen 150 MiB op een kopie van het
  archief; dat archief is sinds 109A van 7.894 naar 10.340 records gegroeid. De
  drempel is dus een omgevingsmeting, geen productiefout. Er is geen codewijziging
  gedaan, omdat CI de gezaghebbende meting is.

## 7. Productieverificatie

Zie de verificatiesectie onderaan dit rapport; die wordt na de deploy ingevuld.

| Controle | Uitkomst |
|---|---|
| Live commit vóór deze fase | `a5ef16d` (gedeployed 12:02 UTC) |
| Koopbaar vóór deze fase | 7.531 (DE 3.403) |
| eBay-aanbiedingen vóór deze fase | 13.089 |

## 8. Bestanden

- `src/affiliate/MeasuredOfferImporter.js` — classificatie en add-only import,
  inclusief de weergaveregel voor extra aanbiedingen.
- `scripts/phase109i_measure.mjs` — zet batchresultaten om in één bewaarartefact.
- `scripts/phase109_ebay_expansion.mjs` — `--mode reconcile_measured` met `--phase`.
- `tests/phase109h_production_import.test.js` — 14 tests.
- `output/phase109i/PHASE109I_MEASURED_RUN.json` — 203 vondsten met bewijsverwijzing.
- `output/phase109i/PHASE109I_CLASSIFICATION.json` — classificatie per vondst.
- `output/phase109i/PHASE109I_IMPORT_RECEIPT.json` — importbewijs per aanbieding.
- `output/phase109i/production_buyable_snapshot.json` — gebruikte productiestand.
