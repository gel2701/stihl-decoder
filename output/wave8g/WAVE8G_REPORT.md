# Wave 8G — Product Identity Intelligence & Evidence Recovery

Gemeten op 11 december 2026, vóór de deploy van deze wave.

## 1. Samenvatting

De muur van Wave 8F was niet verzending maar productidentiteit: 514 van de 620
open kandidaten leverden al aan NL en misten alleen een tweede, zelfstandig
bewijs dat de aanbieding het exacte STIHL-onderdeel is.

Deze wave heeft dat bewijs uit eigen bezit gehaald in plaats van het te kopen:

- een productidentiteitsindex over alle 18.480 onderdelen, opgebouwd uit de
  catalogus, de STIHL-modelfitments, actieve eBay-aanbiedingen met een exacte
  MPN, de geverifieerde Amazon-registry en bewezen supersessies;
- de matcher leest nu ook Nederlandse, Italiaanse, Spaanse en Poolse
  MPN-velden, OEM-verwijzingen, model-families en meertalige GTIN-velden;
- 620 kandidaten zijn offline opnieuw beoordeeld zonder één API-call;
- daarna zijn 63 gerichte `getItem`-calls gedaan bij kandidaten waarvan de
  identiteit al bewezen was: 62 bevestigden NL-levering;
- resultaat: **66 nieuwe ACTIVE-aanbiedingen** en **40 nieuwe koopbare
  onderdelen**, voor 84 HTTP-requests.

## 2. Hergebruik van bestaande kennis

Gebruikt, zonder nieuwe download:

| Bron | Gebruik |
| --- | --- |
| `data/stihl_database.db` (18.480 onderdelen, 181.394 fitments) | model-families per onderdeelnummer |
| `data/parts_catalog.json` | NL/EN/DE namen en zoekaliassen |
| `data/affiliate/ebay_offers.json` (9.116 ACTIVE) | GTIN's van aanbiedingen met een exacte MPN |
| `data/affiliate/verified_amazon_registry.json` (3.579 rijen) | `ean_gtin` + fabrikant-MPN, onafhankelijk van eBay |
| `data/parts_supersessions.json` | bewezen vervangende onderdeelnummers |
| `data/affiliate/needs_evidence_candidates.json` | 662 opgeslagen kandidaten met `raw_item` |

De in de opdracht genoemde `stihl_parts_knowledge_graph.json`,
`stihlusa_knowledge_graph.json`, `stihl_local_library.db` en
`stihl_archive_documentation.db` bestaan niet in deze repository. De kennis
zit in de SQLite-database en de catalogus hierboven; daar is op gebouwd.

## 3. Product Identity Index

Nieuw, maar geen tweede matching-engine: `src/affiliate/ProductIdentityIndex.js`
is een leeslaag die per onderdeelnummer zegt welke feiten het project al bezit.
De beslissing blijft bij `OfferEvidenceMatcher`.

| Veld | Dekking |
| --- | --- |
| Onderdelen in de index | 18.480 |
| Met GTIN/EAN/UPC | 853 (952 nummers) |
| Met model-fitments | 10.379 |
| Met bewezen vervangend nummer | 22 |
| GTIN-bronnen | 2.873 eBay ACTIVE met exacte MPN, 66 Amazon-registry |

Onafhankelijkheidsregel: een GTIN telt alleen als de bron het nummer zelf aan
het onderdeelnummer koppelt. Een GTIN die alleen op de kandidaat-aanbieding
staat, wordt nooit gebruikt om diezelfde aanbieding te bewijzen.

Voor de 398 onderdeelnummers uit de ledger: 9 hebben een GTIN, 367 een
model-fitment, 0 een bewezen vervanging. Dat verklaart meteen waarom de
GTIN-route klein blijft.

## 4. Wat de matcher nu herkent

`src/affiliate/OfferEvidenceMatcher.js`:

- **MPN-velden**: `Onderdeelnummer fabrikant`, `Artikelnummer van fabrikant`,
  `Codice produttore`, `Numero parte produttore`, `Número de pieza del
  fabricante`, `Código de fabricante`, `Numer części producenta`,
  `Numer katalogowy`, naast de bestaande Duitse, Engelse, Franse en Nederlandse
  namen. Alleen een exact 11-cijferig nummer telt.
- **OEM-verwijzing**: `OEM-Vergleichsnummer(n)`, `OEM number`, `OEM ref`.
  Aparte bron (`EBAY_ITEM_ASPECT_OEM_REFERENCE`), ook alleen bij een exacte match.
- **Model-familie**: `MS 150 TC / 151 TC` matcht de catalogusmodellen `MS 150`
  en `MS 151`. Nieuwe bron `EBAY_ITEM_ASPECT_MODEL_FAMILY`; de suffix verbergt de
  familie niet meer. `MM` is als familie toegevoegd.
- **GTIN-velden**: `GTIN`, `EAN`, `EAN-nummer`, `UPC`, `Barcode`, `Strichcode`,
  `Code-barres`, `Codice a barre`, `Código de barras`.
- **GTIN-hardening**: controlecijfer verplicht via `validateGtin`, UPC en EAN
  worden als GTIN-14 vergeleken, en placeholders (`Non applicable`,
  `Nicht zutreffend`, `Does not apply`, `N/A`, `Non specificato`, `Nie dotyczy`)
  zijn nooit een identifier.
- Een afgekapt aspect (`Herstellernummer=1146`) blijft onbewezen; eBay vult dat
  veld op veel aanbiedingen met alleen de eerste groep.

`EbayHighVolumeEngine.classifyPart()` geeft catalogus-GTIN's nu door aan de
identiteitsbeslissing, zodat een listing-GTIN alleen tegen exterior bewijs telt.

## 5. Offline pass over alle 620 kandidaten

| Uitkomst | Aantal |
| --- | --- |
| Onderzocht | 620 |
| Offline opnieuw beoordeeld (0 calls) | 620 |
| Productidentiteit bewezen na herlezing | 67 |
| · via model-familie | 69 matches |
| · via exact model | 4 matches |
| · via OEM-verwijzing | 2 matches |
| Herkende internationale MPN-velden | 68 |
| Herkende modelvelden | 392 |
| GTIN-velden gelezen | 19 |
| Placeholder-GTIN's genegeerd | 0 (kwamen niet voor) |
| Ongeldige controlecijfers genegeerd | 0 |
| GTIN's gekoppeld aan catalogusbewijs | 0 |

De 19 syntactisch geldige kandidaat-GTIN's leveren geen koppeling op: geen van
die nummers staat in een onafhankelijke bron voor hetzelfde onderdeelnummer.
Een geldig EAN is dus geen compatibiliteitsbewijs, precies zoals de opdracht
eist. De GTIN-route is hiermee uitgeput, niet versoepeld.

## 6. Gerichte live aanvulling

Alleen kandidaten met bewezen identiteit en zonder verzendbewijs kregen één
`getItem` met de NL-context inclusief postcode `1017AB`.

| Uitkomst | Aantal |
| --- | --- |
| `getItem`-calls | 63 |
| NL-levering bevestigd | 62 (98,4%) |
| Geen bestemming terug | 1 |
| Fout | 0 |

## 7. Activaties

| Uitkomst | Aantal |
| --- | --- |
| Nieuwe ACTIVE-aanbiedingen | **66** |
| · eBay NL | 52 |
| · eBay DE | 14 |
| Nieuwe koopbare onderdelen | **40** |
| Bewijs uit opgeslagen snapshot | 3 |
| Bewijs uit eerdere postcode-run | 1 |
| Bewijs uit nieuwe postcode-`getItem` | 62 |

Winkel vóór → na: 9.116 → **9.182** ACTIVE (NL 6.539 → 6.591, DE 2.577 → 2.591),
3.011 → **3.051** onderdeelnummers met een kooplink.

## 8. Nieuwe commerciële ontdekking (pilot)

Eén nieuwe strategie is gemeten: zoeken op catalogus-GTIN voor onderdelen zonder
kooplink. 34 doelen, 20 zoekcalls, **0 teruggegeven items**. eBay's zoekindex
matcht een pure GTIN-string niet in titels. De strategie is daarna gestopt; er
is niet doorgezocht op een methode die aantoonbaar niets oplevert.

## 9. Calls, quotum en vermeden calls

| Post | Aantal |
| --- | --- |
| HTTP-requests totaal | 84 |
| · `getItem` | 63 |
| · zoekopdrachten | 20 |
| · OAuth | 1 |
| Cachetreffers | 0 |
| Browse-quotum vóór | 3.470 gebruikt, 1.530 over |
| Browse-quotum na | 3.630 gebruikt, 1.370 over |
| Door eBay geregistreerd tijdens de run | +160 |
| Verklaard door de runner | 84 |

Het verschil komt uit de meetvertraging van Developer Analytics: eBay boekt de
20 zoekcalls en een deel van de `getItem`-calls later. Er zijn geen calls
verborgen of omzeild; bulk `getItems` is niet aangeraakt.

- Calls per nieuwe ACTIVE-aanbieding: **84 / 66 = 1,27** (doel < 10).
- Calls per nieuw koopbaar onderdeel: **84 / 40 = 2,10**.
- Vermeden calls: 620 offline beoordelingen hadden elk een `getItem` gekost
  (620 calls). De identiteitsfeiten kwamen uit de winkel, de Amazon-registry en
  de supersessieregistry in plaats van uit nieuwe zoekopdrachten.

## 10. Reststand

| Post | Aantal |
| --- | --- |
| Open kandidaten | 542 (was 620) |
| Unieke onderdeelnummers | 328 (was 365) |
| Geblokkeerd op verzendbewijs | 475 |
| Geblokkeerd op productidentiteit | 67 |
| Waarvan met NL-levering bevestigd | 48 |
| Hersteld in de ledger | 118 |
| Afgewezen (bewezen fout) | 2 |

De 48 kandidaten met bevestigde NL-levering missen alleen nog identiteit; daar
is geen API-call voor nodig, wel een nieuwe onafhankelijke bron. De 475
verzendblokkades vragen een nieuwe `getItem`-ronde met postcode, maar alleen
nadat hun identiteit bewezen is.

## 11. Correctheid en veiligheid

- Two-Gate is niet versoepeld: elke activatie loopt via
  `EbayHighVolumeEngine.evaluateOffer()` met dezelfde poorten.
- Geen zelfcertificering: de kandidaat-aanbieding levert nooit zijn eigen
  GTIN-bewijs.
- Geen verzonnen bewijs en geen kunstmatige datumvernieuwing; `first_seen_at`
  blijft de oorspronkelijke datum.
- Placeholders en ongeldige controlecijfers tellen niet.
- REJECTED blijft gereserveerd voor bewezen foute matches. Hersteld: een
  part-level activatie heropende eerder een afgewezen ándere aanbieding van
  hetzelfde onderdeel. `markRecovered()` slaat afgewezen rijen nu over, met test.
- Bestaande ACTIVE-aanbiedingen zijn niet aangeraakt.

## 12. Release

- Tests: `tests/wave8g_product_identity.test.js` (16 assertions) groen,
  `phase80_affiliate_activation` (12) groen, `check_affiliate_consistency` schoon.
- CI groen op head `1400739` (`node-contract-tests`, `browser-e2e`,
  `trust-audit`). De fixture van `phase108c` kreeg een geldig GS1-controlecijfer;
  de assertie bleef ongewijzigd.
- PR #302 squash-merged als `c7a302e`.

## 13. Productie na deploy (gemeten 2026-12-11T23:28:26Z)

| Post | Voor | Na |
| --- | --- | --- |
| Unieke koopbare onderdelen | 7.117 | **7.157** |
| eBay-onderdelen met kooplink | 5.369 | **5.409** |
| eBay ACTIVE-aanbiedingen | 11.840 | **11.906** |
| Amazon ACTIVE-aanbiedingen | 3.446 | 3.446 |
| NL-koopdekking (eBay) | 4.217 | **4.254** |
| DE-koopdekking (eBay) | 2.000 | **2.011** |

Mijlpaal 12.000 eBay-aanbiedingen: nog 94. Mijlpaal 7.500 koopbare
onderdelen: nog 343.

Steekproef `/onderdeelnummer/11439890600/`, `/42441952000/` en
`/48696408200/`: HTTP 200 met eBay-kooplink en campid `5339245312`.
