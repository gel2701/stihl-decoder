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
onderdelen) en met het archief zoals het vóór deze fase was (10.413 ACTIVE,
3.702 unieke onderdelen). Bewijs per aanbieding:
`output/phase109i/PHASE109I_CLASSIFICATION.json`.

| Uitkomst | Aantal | Betekenis |
|---|---:|---|
| `ALREADY_ACTIVE` | 0 | dezelfde aanbieding was al actief |
| `PART_ALREADY_BUYABLE` | 190 | onderdeel is al koopbaar, de aanbieding is nieuw |
| `READY_TO_ACTIVATE` | 13 | onderdeel nog niet koopbaar, bewijs compleet (10 NL, 3 DE) |
| `NEEDS_EVIDENCE` | 0 | — |
| `REJECTED` | 0 | — |

De weergaveregel bepaalt of een extra aanbieding iets toevoegt. De onderdeelpagina
houdt één directe aanbieding per aanbieder (`getPartAffiliateOffers`) en daarna één
per aanbieder plus originaliteit en verpakking (`consolidateOffersForDisplay`). Een
tweede eBay-aanbieding op hetzelfde onderdeel wordt dus nooit een tweede knop. Van de
190 `PART_ALREADY_BUYABLE` hebben er 155 al een eBay-knop (114 NL, 41 DE) en zijn om
die reden niet geïmporteerd. De andere 35 zijn originele STIHL-aanbiedingen op een
onderdeel dat alleen aftermarket toont; die mogen de bestaande knop vervangen.

## 3. Promotie naar productie

De import gebruikt de bestaande poort (`toCanonicalEbayOffer`: `ACCEPT`, actief
matchtype, bevestigde levering, exact campagne-id) en schrijft alleen bij in het
gecommitte archief.

| Controle | Uitkomst |
|---|---|
| Nieuwe ACTIVE eBay-aanbiedingen in het archief | 91 |
| Waarvan nieuwe unieke koopbare onderdelen | 13 (10 NL, 3 DE) |
| Waarvan extra aanbieding op een al koopbaar onderdeel | 78 (30 NL, 48 DE) |
| Waarvan origineel STIHL | 36 |
| Archief ACTIVE voor → na | 10.413 → 10.504 |
| Archief unieke onderdelen voor → na | 3.702 → 3.793 |
| Archief DE-aanbiedingen voor → na | 3.612 → 3.663 |
| Door de poort geweigerd | 0 |
| Conflicten | 0 |
| Na schrijven geverifieerd | ja |
| Tweede identieke import | 0 nieuwe records |

De 78 extra aanbiedingen zijn geldig en bewaard als alternatief, net als de bestaande
praktijk in het archief (gemiddeld bijna drie aanbiedingen per onderdeel). Ze leveren
geen tweede knop op: één eBay-aanbieding per onderdeel blijft de regel.

De 13 nieuwe onderdelen kwamen uit de gemeten lijst (4) en uit de runstore-delta (9).

## 4. De tellingen 7.485 → 7.503 → 7.531

| Moment | Commit | Koopbaar | Verklaring |
|---|---|---:|---|
| Start 109H (02:30 UTC) | `aa2b613` | 7.485 | nulpunt |
| Bij de import (02:58 UTC) | `8b35115` | 7.503 | +18 door de dual-market-uitbreiding (#346) die op dat moment werd gepubliceerd |
| Na de import (03:08 UTC) | `84ffaad` | 7.531 | +28 uit de 193 gemeten links van 109G |

#346 voegde in het archief 40 nieuwe onderdelen toe (3.602 → 3.642) en 151 nieuwe
Duitse onderdelen (1.871 → 2.022). De productie groeide in dat venster met 18 unieke
koopbare onderdelen. Dat verschil komt doordat de productiestore geen subset van het
archief is: productie had 12.926 eBay-aanbiedingen, het archief 10.249. Een deel van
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

- Amazon.nl en Amazon.de: niet gewijzigd (3.446 actieve aanbiedingen voor en na).
- eBay.nl en eBay.de: dezelfde poort, dezelfde campagne-id's, dezelfde
  marktplaatscontrole. De weergaveregels zijn niet gewijzigd; de import volgt ze.
- Two-Gate en marktplaatsgebonden levering: ongewijzigd, elke import gaat erdoorheen.
- NL- en DE-indexatie: niet gewijzigd.
- `npm run test:gate` groen; 14 tests voor de importmodule groen.
- `tests/phase109a_memory_and_resilience.test.js` test 3 faalt lokaal in deze
  omgeving, maar dezelfde test slaagt in CI op `a5ef16d` en `8f9cb3a` (alle 6 shards
  groen). De test meet het extra geheugen van de engine tegen 150 MiB op een kopie van
  het archief; dat archief is sinds 109A van 7.894 naar 10.504 records gegroeid. De
  drempel is dus een omgevingsmeting, geen productiefout. Er is geen codewijziging
  gedaan, omdat CI de gezaghebbende meting is.

## 7. Productieverificatie

Live gecontroleerd op `8f9cb3a` (gedeployed 12:10 UTC) via de openbare monitor en de
echte onderdeelpagina's.

| Controle | Voor | Na | Verschil |
|---|---:|---:|---:|
| Unieke koopbare onderdelen | 7.531 | **7.544** | +13 |
| Waarvan Duitsland | 3.403 | 3.403 | 0 |
| Actieve eBay-aanbiedingen | 13.089 | 13.173 | +84 |
| Actieve Amazon-aanbiedingen | 3.446 | 3.446 | 0 |

- Alle 13 nieuwe onderdelen staan in de monitor met de juiste marktplaats: 10 ×
  `ebay.nl`, 3 × `ebay.de`. Geen enkele ontbreekt.
- 7 van de 91 archiefrecords hadden in de persistente store al dezelfde
  aanbiedingssleutel; de add-only boot-reconciliatie liet die ongemoeid. Daarom +84
  gepubliceerde aanbiedingen bij +91 archiefrecords.
- Steekproef op de echte pagina's: `/onderdeelnummer/41441218900/` (nieuw, NL),
  `/onderdeelnummer/00009970606/` (nieuw, DE) en
  `/onderdeelnummer/61407042100/` tonen een directe eBay-knop in "Direct bestellen"
  met `rel="sponsored nofollow noopener"`, de juiste marktplaats-rotatie
  (`1346-53482-19255-0` voor NL, `707-53477-19255-0` voor DE) en
  `campid=5339245312`.
- Bewuste controle van de grens: `/onderdeelnummer/00007913104/` toont één eBay-knop.
  De extra Duitse aanbieding is gepubliceerd maar niet zichtbaar, omdat het onderdeel
  al een eBay-knop had. Dat is de regel die ook de import toepast.
- De 48 extra Duitse aanbiedingen leveren geen Duitse dekking op: ze hebben
  NL-levering en geen Duits leveringsbewijs, dus de Duitse pagina toont ze niet als
  directe aanbieding. Duitse dekking blijft 3.403.
- Tijdens de deploy gaf de site kort 502; daarna 200. Dat is een herstart, geen
  datamigratiefout: dezelfde commit en dezelfde tellingen daarna.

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
