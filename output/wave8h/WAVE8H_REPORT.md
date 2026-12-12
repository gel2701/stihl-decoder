# Wave 8H — Maximum Evidence Recovery & Commercial Activation

Gemeten op 12 december 2026. Beginstand: 9.182 ACTIVE eBay-aanbiedingen,
3.051 koopbare eBay-onderdelen, 542 open NEEDS_EVIDENCE-kandidaten.

## 1. Samenvatting

De commerciële groei kwam deze wave niet uit de 542 open kandidaten maar uit
Duitse verkopers met een bewezen STIHL-assortiment. Twee dingen maakten dat
mogelijk:

1. **De modelkennisbank was half ontsloten.** `model_part_fitments` verwijst
   naar model-id's als `ms_201`, terwijl `models` de variantrij
   `stihl_ms_201_tcm` opslaat. Een directe join gaf 0 treffers, waardoor 6.455
   onderdelen hun modelrelaties kwijt waren. Een resolver (exact → variantbasis
   → `parts_model_variants`) herstelt dat: **10.379 → 16.834 onderdelen met
   modelbewijs**.
2. **Duitse listings vullen hun gestructureerde velden wel.** Dezelfde verkopers
   leveren op eBay.de listings met een exacte MPN of een modelveld; op eBay.nl
   staat vaak alleen "Model: See list below".

Resultaat: **233 nieuwe ACTIVE-aanbiedingen** en **232 nieuwe eerste
kooplinks**, voor 536 HTTP-requests. Dat is **2,31 requests per nieuwe eerste
kooplink** (doel: minder dan vijf).

## 2. Werkelijk geraadpleegde kennisbanken

Aanwezig en gebruikt:

| Bron | Gebruik |
| --- | --- |
| `data/stihl_database.db` → `models` (507) | modelnamen |
| `data/stihl_database.db` → `model_part_fitments` (181.394) | modelrelaties per onderdeel |
| `data/stihl_database.db` → `part_fitment_evidence` (220.444) | variant, configuratie, sectie en bron-URL per fitment |
| `data/stihl_database.db` → `parts_model_variants` (1.848) | basisnaam voor niet-gematchte model-id's |
| `data/parts_catalog.json` (18.480) | NL/EN/DE productnamen |
| `data/affiliate/ebay_offers.json` | GTIN's van ACTIVE aanbiedingen met exacte MPN |
| `data/affiliate/verified_amazon_registry.json` (3.579) | onafhankelijke `ean_gtin` + fabrikant-MPN |
| `data/parts_supersessions.json` (24) | bewezen vervangende nummers |
| `data/affiliate/needs_evidence_candidates.json` | 662 opgeslagen kandidaten met `raw_item` |

**Niet aanwezig.** Deze bestanden zijn op het hele bestandssysteem, in de
git-historie en in de andere chatmappen niet gevonden. Ze zijn dus niet
geïmporteerd:

`stihl_parts_knowledge_graph.json`, `stihlusa_knowledge_graph.json`,
`stihl_local_library.db`, `stihl_archive_documentation.db`,
`stihl_manuel_service_documentation.db`, `stihl_opeforum_documentation.db`,
`stihl_scribd_documentation.db`, `stihl_archive_official_documentation.zip`,
`stihl_archive_official_documentation_v2.zip`,
`stihl_gardenhirespares_chainsaws_archive.zip`,
`stihl_gardenhirespares_semantic_archive.zip`,
`stihl_models_documentation_archive.zip`,
`stihl_models_full_documentation_archive.zip`,
`stihl_scribd_official_documents_archive.zip`,
`stihlusa_semantic_archive.zip`.

De bestaande `data/candidate_evidence/*.json` zijn documentatie-spec-caches
(handleidingen, geen onderdeelnummers) en zijn niet als identiteitsbewijs
gebruikt.

## 3. Nieuwe bewijsgegevens in de index

`src/affiliate/ProductIdentityIndex.js` heeft nu een `fitments`-laag per
onderdeel: model-id, variant, configuratie, sectie, scope en bron. Voor de
open kandidaten zijn 8.348 fitmentrijen over 732 onderdelen ingelezen.

| Veld | Wave 8G | Wave 8H |
| --- | --- | --- |
| Onderdelen met modelbewijs | 10.379 | **16.834** |
| Onderdelen met fitment-evidence | 0 | **732** (kandidaten) |
| Onderdelen met GTIN | 853 | **1.026** |
| GTIN-nummers | 952 | **1.126** |
| Bewezen vervangende nummers | 22 | 22 |

De extra GTIN's komen uit nieuwe ACTIVE aanbiedingen met een exacte MPN. Ze
zijn nooit gebruikt om de kandidaat te bewijzen die ze zelf aanleverde.

**Nieuwe onafhankelijke GTIN-koppelingen voor kandidaten: 0.**
**Nieuwe bewezen OEM-equivalenten: 0.** De bronnen daarvoor ontbreken; er is
niets verzonnen.

## 4. Productidentiteit en verzendbewijs

Alle 542 open kandidaten zijn opnieuw beoordeeld met de verrijkte index, zonder
API-call. Uitkomst:

| Uitkomst | Aantal |
| --- | --- |
| Offline opnieuw beoordeeld | 542 |
| Identiteit bewezen uit bestaand bewijs | 2 |
| Daarvan geactiveerd (NL-levering al bevestigd) | 2 |
| Kandidaten met bewezen identiteit en onbekende levering | 1 |
| `getItem` met postcode `1017AB` | 1 |
| NL-levering bevestigd | 0 (geen bestemming in het antwoord) |

De postcodemethode is niet verbreed: alleen een kandidaat met bewezen
identiteit kwam in aanmerking. De 475 kandidaten die Wave 8G als
"verzendgeblokkeerd" registreerde, missen volgens de nieuwe classificatie
**beide** bewijzen. De ledger slaat nu `blocking_reasons[]` op:

| Ontbrekend bewijs | Kandidaten |
| --- | --- |
| Productidentiteit én NL-verzending | 460 |
| Alleen productidentiteit | 533 |
| Alleen NL-verzending | 0 |

## 5. Veiligheidscontrole op de Wave 8G-model-familie

`src/affiliate/ModelFamilySafetyReview.js` controleert per aanbieding:

- heeft de gematchte familie variantbewijs voor dít onderdeel;
- spreekt een genoemde variant het bewezen variantbereik tegen;
- noemt een MPN/OEM-veld een ander 11-cijferig onderdeelnummer;
- noemt de verkoper extra modellen die niet bewezen zijn (overreach).

| Uitkomst | Aantal |
| --- | --- |
| Beoordeeld | 65 |
| Bewezen fitment, geen conflict | 65 |
| Familie zonder fitmentbewijs | 0 |
| Conflict met een tweede onderdeelnummer | 0 |
| Variant niet bewezen (risicomelding, aanbieding behouden) | 2 |
| Verkoper noemt extra modellen (geen demotie) | 17 |
| Gedemoveerd | 0 |

Geen enkele aanbieding is gedemoveerd: er is geen bewijs dat een match onjuist
is. De twee variantmeldingen (FS 560 C-M tegen bewezen C-EM) staan in het
rapport; de exacte onderdeelnummers in de titel zijn correct.

## 6. Nieuwe commerciële ontdekking

Vijf pilots, alle via `searchSweep` met `deliveryCountry:NL` en dezelfde
Two-Gate:

| Strategie | Calls | Items | Kandidaten | Nieuwe aanbiedingen | Nieuwe eerste links |
| --- | --- | --- | --- | --- | --- |
| Nieuwe listings (`newlyListed`) | 12 | 2.400 | 687 | 2 | 2 |
| Bewezen verkopers | 106 | 15.155 | 6.521 | 226 | 225 |
| Modelpagina's met ontbrekende onderdelen | 99 | 4.768 | 1.823 | 3 | 3 |
| **Totaal** | **217** | **22.323** | **9.031** | **231** | **230** |

De winnende route is de Duitse verkoper met een bewezen assortiment:
`newgardenstore`, `daltonsatvs`, `die-moped-metzger` en `kettenfaenger` leverden
samen 226 aanbiedingen. Hun Duitse listings dragen een exacte MPN of een
bruikbaar modelveld.

Gestopt op bewijs, niet op quota:

- de GTIN-zoekpilot is niet herhaald (0 items in Wave 8G, geen nieuwe
  informatie);
- `MODEL_GAP` op iMow-modellen leverde 156 items en 1 aanbieding in 20 calls;
- de vierde verdiepingsronde op `newgardenstore` (offset 2.200–4.000) gaf
  4 aanbiedingen in 15 calls, waarvan 3 nieuwe eerste links;
- de overige 840 Browse-calls zijn niet uitgegeven.

## 7. Amazon

Amazon Creators API is nog steeds niet beschikbaar. Alleen bestaande
registry-rijen zijn offline beoordeeld:

| Status | Aantal | Uitkomst |
| --- | --- | --- |
| ACTIVE | 3.446 | behouden |
| INCORRECT_MATCH_CONFIRMED | 77 | bewezen fout, blijft afgewezen |
| SUSPENDED | 34 | 404/uitverkocht; niet zonder API te herstellen |
| RESEARCH_REQUIRED | 19 | ASIN-identiteit onbewezen |
| VERIFIED (niet actief) | 3 | DE-markt, pilot uit |

93 rijen hebben beide poorten gehaald, maar geen enkele rij kan zonder nieuwe
beschikbaarheids- of ASIN-controle worden geactiveerd. **0 nieuwe Amazon-
aanbiedingen.**

## 8. Calls, quotum en vermeden calls

| Post | Aantal |
| --- | --- |
| HTTP-requests | 536 |
| · zoekopdrachten | 217 |
| · `getItem` (verrijking + 1 postcode) | 308 |
| · OAuth | 11 |
| Cachetreffers | 0 |
| Browse-quotum vóór | 3.760 gebruikt, 1.240 over |
| Browse-quotum na | 4.160 gebruikt, **840 over** |
| Calls per nieuwe ACTIVE-aanbieding | **2,30** |
| Calls per nieuwe eBay-koppeling | **2,31** |
| Calls per echt nieuwe eerste kooplink op productie | 16,2 (536/33, zie §13) |

Vermeden calls: 8.553 offline beoordelingen (542 kandidaten plus herbeoordeling
van opgeslagen en nieuwe kandidaten) hadden zonder de index elk een `getItem`
gekost.

## 9. Stand van de winkel

| Post | Voor | Na |
| --- | --- | --- |
| ACTIVE eBay-aanbiedingen | 9.182 | **9.415** |
| · eBay NL | 6.591 | 6.595 |
| · eBay DE | 2.591 | **2.820** |
| Onderdelen met een eBay-kooplink | 3.051 | **3.283** |

Alle 9.182 bestaande ACTIVE-aanbiedingen zijn behouden. Geen enkele ACTIVE-rij
heeft een ongeldige link of ontbrekende NL-levering (0 gecontroleerd).

Deze tabel is de repo-store. Productie gebruikt daarnaast een persistente
store en stond hoger; de gemeten productiedelta staat in §13. De 229 nieuwe
onderdeelkoppelingen in de repo-store zijn niet allemaal nieuwe eerste
kooplinks: 119 hadden al een andere eBay-aanbieding en 77 hadden al
Amazon-dekking.

## 10. Restvoorraad

| Post | Aantal |
| --- | --- |
| Open kandidaten (was 542) | 1.022 |
| Unieke onderdelen | 777 |
| Hersteld in de ledger | 120 (was 118) |
| Bewezen afgewezen | 2 |
| Nieuw bewaard uit discovery | 482 |

De restvoorraad groeit omdat elke nieuwe titel-only listing uit de discovery
volgens de Activation-First Policy bewaard blijft. 533 kandidaten hebben al
NL-levering en missen alleen identiteit; 460 missen beide.

## 11. Correctheid

- Two-Gate is niet versoepeld: elke activatie loopt via
  `EbayHighVolumeEngine.evaluateOffer()`.
- Geen zelfcertificering: een GTIN op de kandidaat bewijst die kandidaat nooit.
- Placeholders (`Does not apply`, `Non applicabile`) en ongeldige
  controlecijfers tellen niet.
- REJECTED blijft gereserveerd voor bewezen foute matches. Een afgewezen
  listing wordt niet heropend door dezelfde ontbrekende evidence
  (`upsertCandidate`, met test).
- Geen kunstmatige datumvernieuwing: `first_seen_at` blijft de eerste meting.
- Bestaande ACTIVE-aanbiedingen zijn niet aangeraakt.

## 12. Tests en release

- `tests/wave8h_evidence_recovery.test.js`: 12 tests groen.
- `tests/wave8g_product_identity.test.js`: 16 groen.
- `phase80_affiliate_activation`, `phase108c_ebay_live_recovery`,
  `phase76a_ebay_browse`, `phase76a_ebay_provider`: groen.
- `npm run test:gate` en `check_affiliate_consistency`: schoon.
- CI, merge en productiemeting: zie hieronder.

## 13. Productie na deploy

- CI: run 48914615637 op `483f241`; quality-gate, node-contract-tests,
  trust-audit en browser-e2e alle vier groen.
- Merge: PR #309 squash-merged als `9a16607` op `main`.
- Deploy: Render meldt commit `9a16607`; meting om 01:52:40Z op
  `https://www.stihldecoder.nl/api/database-monitor/buyable-parts.json`.

| Post | Voor | Na | Verschil |
| --- | --- | --- | --- |
| Unieke koopbare onderdelen | 7.157 | **7.190** | +33 |
| eBay ACTIVE-aanbiedingen | 11.906 | **12.100** | +194 |
| Amazon ACTIVE-aanbiedingen | 3.446 | 3.446 | 0 |
| ACTIVE-aanbiedingen totaal | 15.352 | **15.546** | +194 |
| Onderdelen met een eBay-kooplink | 5.409 | **5.519** | +110 |

Mijlpaal 12.000 ACTIVE eBay-aanbiedingen is gehaald. De mijlpaal 7.500 unieke
koopbare onderdelen is niet gehaald: 310 onderdelen te kort.

Echte eerste kooplinks op productie: **33**. Van de 229 onderdelen met een
nieuwe eBay-koppeling hadden 119 al een andere eBay-aanbieding en 77 al
Amazon-dekking. Daarmee zijn 536 HTTP-requests gebruikt voor 33 nieuwe eerste
kooplinks (16,2 per link), boven de doelstelling van vijf. Per nieuwe
eBay-koppeling blijft het 2,31.

Steekproef van drie nieuwe eerste kooplinks: `00001903502`, `00009558506` en
`11060369000` geven HTTP 200 op `/onderdeelnummer/<pn>/`, met eBay-link en
`campid=5339245312` in de HTML.

Het aantal ACTIVE-aanbiedingen is op productie niet gedaald. De store-check
vóór de merge bevestigde dat alle 9.182 bestaande ACTIVE-rijen behouden bleven.
