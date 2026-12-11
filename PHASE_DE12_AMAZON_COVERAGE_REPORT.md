# Fase DE-12 — van bewezen Amazon.de-aanbod naar zichtbare Duitse koopknoppen

Vastgesteld op 11 december 2026. Basis: DE-11, productiecommit `4b3e1c1`.
Deze fase verandert geen poort, geen marketplace-regel en geen bewijsregel. Zij
maakt de Duitse catalogus groter waar het bewijs al lag.

## 1. Waarom de 874 bewijzen niet zichtbaar waren

Gemeten met `scripts/de12_coverage_analysis.mjs` (uitvoer:
`data/affiliate/de12_coverage_analysis.json`):

| Meting | Aantal |
| --- | --- |
| DE-11-aanbiedingen in het register | 874 |
| Unieke ASIN's | 874 |
| Unieke onderdelen | 873 |
| Onderdelen in een gedocumenteerde modelcatalogus | 592 |
| Onderdelen zonder gedocumenteerde modelrelatie | 281 |
| Onderdelen op een van de 43 gepubliceerde Duitse modellen | **0** |

De claim uit DE-11 klopt: geen enkel nieuw bewijs lag op een gepubliceerde Duitse
modelpagina. Twee oorzaken:

1. **320 onderdelen horen bij modellen die ook na deze batch geen Duitse pagina
   hebben** (waaronder de 21 `EVIDENCE_STORE_LINKED`-records). Het bewijs is
   geldig, maar er is geen pagina om het op te tonen. Daarvan zijn er 272 met
   deze batch zichtbaar geworden; de rest wacht op een volgende batch.
2. **281 onderdelen hebben geen gedocumenteerde model-onderdeelrelatie.** Die
   kunnen niet op een modelpagina verschijnen zonder een relatie te verzinnen.
   Zij blijven NEEDS_EVIDENCE op paginaniveau en zijn niet geactiveerd.

## 2. Nieuwe Duitse modellen (27)

De rangschikking volgt de opdracht: eerst het aantal onderdelen met nieuw
bewezen Amazon.de-aanbod, dan het aantal onderdelen dat daarmee voor het eerst
direct koopbaar wordt, dan de bestaande eBay.de-dekking.

| Model | Nieuw DE-bewijs | Eerste Duitse kooplink | eBay.de | Onderdelen |
| --- | --- | --- | --- | --- |
| MS 290 | 37 | 32 | 59 | 219 |
| MS 390 | 37 | 31 | 61 | 213 |
| MS 310 | 36 | 31 | 60 | 228 |
| 039 | 36 | 30 | 58 | 218 |
| 029 | 35 | 30 | 30 | 178 |
| TS 420 | 33 | 23 | 92 | 240 |
| MS 380 | 28 | 28 | 26 | 205 |
| 038 | 28 | 28 | 21 | 193 |
| TS 700 | 28 | 25 | 45 | 271 |
| TS 800 | 28 | 25 | 38 | 257 |
| MS 231 | 26 | 26 | 34 | 219 |
| MS 381 | 26 | 26 | 28 | 202 |
| 070 | 24 | 24 | 19 | 291 |
| TS 350 | 24 | 22 | 39 | 299 |
| TS 400 | 23 | 21 | 48 | 320 |
| SR 420 | 22 | 22 | 26 | 216 |
| BR 420 | 22 | 22 | 25 | 199 |
| 034 | 22 | 19 | 56 | 246 |
| MS 200 | 21 | 21 | 42 | 208 |
| BR 380 | 21 | 21 | 25 | 182 |
| MS 340 | 21 | 20 | 49 | 219 |
| MS 360 | 20 | 20 | 52 | 222 |
| TS 360 | 20 | 18 | 41 | 308 |
| BR 340 | 19 | 19 | 28 | 211 |
| SR 340 | 19 | 19 | 26 | 215 |
| SR 400 | 19 | 19 | 22 | 211 |
| HT 131 | 12 | 12 | 75 | 382 |

HT 131 komt van de eerdere shortlist: weinig nieuw Amazon-bewijs, maar 75
onderdelen met een eBay.de-aanbieding en de grootste onderdelencatalogus van die
shortlist. SR 340 en SR 400 zijn toegevoegd zodat SR 420 als enige sproeier
ten minste twee verwante modellen heeft; zonder die buren is zijn Duitse pagina
inhoudelijk geïsoleerd.

Niet gepubliceerd: FS 400, FS 75, KM 90, MS 640, 023, 025 uit dezelfde shortlist.
Zij hebben minder nieuw Amazon-bewijs dan de top 27; KM 90 en MS 640 hebben er
zelfs nul. Zij blijven kandidaten voor een volgende batch, niet voor deze.

Records met `data_status = EVIDENCE_STORE_LINKED` blijven buiten een nieuwe
batch: hun Nederlandse pagina is live maar sitemap-vrijgesteld, dus een Duitse
tweeling zou geen indexeerbare partner hebben.

## 3. Wat er zichtbaar is geworden

Gemeten met dezelfde rendering en dezelfde poort als de pagina's zelf
(`scripts/de12_publication_audit.mjs`, uitvoer:
`data/affiliate/de12_publication.json`):

| | voor | na |
| --- | --- | --- |
| Gepubliceerde Duitse modellen | 43 | **70** |
| Gedocumenteerde onderdelen op die pagina's | 3.347 | **5.056** |
| Onderdelen met een directe Duitse koopoptie | 1.404 | **1.782** |
| waarvan Amazon.de | 790 | **1.061** |
| waarvan eBay.de | 719 | **842** |
| DE-11-bewijzen op een gepubliceerde pagina | 0 | **272** |
| Onderdelen met een eerste directe Duitse koopoptie | — | **378** |

Alle 27 nieuwe modelpagina's en alle 27 nieuwe onderdelenpagina's tonen minstens
één directe Duitse koopknop. Geen enkele pagina valt terug op alleen zoeklinks.

**Correctie (DE-13).** De 27 pagina's bevatten 457 onderdelen met een directe
Amazon.de-knop. 186 daarvan hadden die knop al op een van de 43 eerdere
pagina's, dus 271 onderdelen zijn nieuw op het Duitse Amazon.de-vlak
(790 + 271 = 1.061). Een eerder genoemde 267 is met het register niet
reproduceerbaar; `scripts/de13_coverage_completion.mjs` legt alle definities
naast elkaar vast. De aanbodgegevens zijn niet aangepast.

## 4. Alternatieve ASIN's

`data/affiliate/de11_alternative_asins.json` is verwerkt met
`scripts/de12_alternative_triage.mjs`; uitvoer staat in
`data/affiliate/de12_alternative_status.json`.

- 209 alternatieven beoordeeld.
- 14 staan al in het register, waarvan 8 voor hetzelfde onderdeel; die houden hun
  eigen, al beoordeelde status.
- 205 titels noemen het gezochte STIHL-onderdeelnummer, 2 noemen alleen een ander
  nummer, 2 noemen er geen.
- **0 geactiveerd.** Een titel is een verkoopclaim, geen onafhankelijke bron.
  Zonder een niet-marketplace-bron die precies deze ASIN aan fabrikant, MPN en
  het fysieke product koppelt, blijft de kandidaat `ASIN_IDENTITY_UNVERIFIED` en
  dus NEEDS_EVIDENCE. Geen self-certificatie, geen versoepeling.

## 5. Bewijsverversing

`scripts/amazon_de_refresh.mjs --status` (ook `npm run refresh:amazon-de:status`)
geeft nu zonder iets te schrijven de bewijsstand:

- 1.829 Amazon.de-records, 1.669 bruikbaar, 0 bijna verlopen, 0 verlopen,
  160 zonder Duits bewijs;
- eerstvolgende vervaldatum **6 januari 2027** (26 dagen marge);
- `--now=2027-01-20T00:00:00Z` toont dat al het bewijs dan verlopen is en dat er
  zonder nieuwe meting niets wordt herschreven (fail closed);
- alleen de Duitse velden van een bestaand ACTIVE-record kunnen wijzigen; geen
  Nederlandse wijziging, geen statuswijziging, geen nieuwe of verwijderde
  records.

De werkwijze en planning staan in `docs/DE_EVIDENCE_REFRESH_OPERATIONS.md`.

## 6. SEO

- Alle nieuwe pagina's geven lokaal HTTP 200, zijn `index, follow`, hebben een
  self-canonical en wederzijdse hreflang (`de-DE`, `nl-NL`, `x-default`) met hun
  Nederlandse tweeling.
- `/de/sitemap.xml` groeit van 89 naar **143 URL's** (3 vaste pagina's + 2 per
  model), zonder dubbele URL's en met alleen `/de/`-paden.
- `/sitemap-nl.xml` bevat geen enkele `/de/`-URL en verliest geen URL.
- De Duitse homepage en `/de/modelle/` linken alle nieuwe pagina's; de zoekpagina
  toont 70 modellen.

## 7. Productiemeting na deploy

Live gemeten op 11 december 2026 tegen commit `a6490d8` (deployed 19:34 UTC) met
`scripts/de12_production_verification.mjs` (uitvoer:
`data/affiliate/de12_production_verification.json`). 20 van 20 controles groen.

| Controle | Uitkomst |
| --- | --- |
| 12 model- en 12 onderdelenpagina's | 200, geen redirect |
| robots | `index, follow` op alle 24 |
| canonical | self-canonical op alle 24 |
| hreflang | `de-DE` zelf, `nl-NL` en `x-default` naar de Nederlandse tweeling |
| H1 | noemt op elke pagina het eigen model |
| directe Amazon.de-knoppen | 664 op de 12 steekproefpagina's |
| directe eBay.de-knoppen | 2.894 op de 12 steekproefpagina's |
| Duitse affiliatetag | `srihldecode00-21`, nergens de Nederlandse tag |
| Amazon.nl-link op een Duitse pagina | 0 |
| `/de/sitemap.xml` | **143** URL's, alleen `/de/`-paden |
| `/sitemap-nl.xml` | **4.333** URL's, 0 `/de/`-paden |
| Nederlandse pagina's | 200, Nederlandse tag en Amazon.nl-link aanwezig |

Mobiel gecontroleerd in de browser op 432 px breed: MS 290-onderdelenpagina
(219 onderdelen, 91 directe Amazon.de-knoppen, knophoogte 44 px), TS 420
modelpagina (240 onderdelen) en HT 131-onderdelenpagina (71 knoppen). Geen
horizontale overflow. De eerste HT 131-kaart toont "Lieferung nach Deutschland
bestätigt" met een Liefernachweis van 07.12.2026, plus de Amazon- en
eBay-knop en de affiliate-disclosure.

## 8. Herhalen

```bash
npm run audit:de12        # analyse + publicatiemeting
npm run triage:de12       # alternatieven beoordelen (activeert niets)
npm run refresh:amazon-de:status
npm run test:de12
node scripts/de12_production_verification.mjs
```
