# Fase DE-13 — Duitse coverage voltooien en Amazon.de-bewijs vernieuwen

Datum: 11 december 2026. Basis: DE-12 op productiecommit `3cef5cc`.
Uitvoer: `data/affiliate/de13_coverage_completion.json`,
`data/affiliate/de13_publication.json`,
`data/affiliate/de13_evidence_renewal_plan.json`,
`data/affiliate/de13_refresh_report.json`,
`data/affiliate/de13_alternative_status.json`,
`data/affiliate/de13_production_verification.json`.

## 1. Nieuwe Duitse modellen — 77

Het Duitse modelbestand groeit van **70 naar 147** modellen. De batch staat in
`src/i18n/dePublication.js` (`DE13_MODEL_SLUGS`) en is geselecteerd met
`scripts/de13_coverage_completion.mjs`.

Een model komt in de batch als het aan alle vier voorwaarden voldoet:

1. een canoniek modelrecord met categorie (publicatiepoort DE-1),
2. een gedocumenteerde onderdelenlijst van minstens **60** onderdelen,
3. minstens **15** onderdelen met een ACTIVE directe Duitse aanbieding
   (Amazon.de of eBay.de met Duits leveringsbewijs),
4. minstens **3** onderdelen die geen enkele eerdere Duitse pagina toonde.

Records met `data_status = EVIDENCE_STORE_LINKED` blijven buiten de batch: hun
Nederlandse pagina is sitemap-vrijgesteld, dus een Duitse tweeling zou geen
indexeerbare partner hebben.

Ranglijst op eerste nieuwe Duitse koopmogelijkheid (kop):

| Model | Eerste Duitse kooplink | Nieuwe DE-bewijzen | Onderdelen |
| --- | --- | --- | --- |
| MS 880 | 18 | 17 | 276 |
| MS 462 C-M | 16 | 14 | 234 |
| FS 160 | 15 | 13 | 243 |
| FS 180 | 15 | 13 | 242 |
| FS 45 | 14 | 9 | 187 |
| MS 201 TC-M | 14 | 16 | 268 |
| FS 220 / FS 280 | 14 | 13 | 225 / 253 |
| MS 271 / MS 291 | 14 | 15 | 195 / 200 |
| BR 450 | 12 | 15 | 150 |
| HL 45 | 12 | 7 | 224 |

De volledige lijst met bedragen per model staat in
`data/affiliate/de13_publication.json` (`pages`).

GSC-zoekvraag is niet beschikbaar: de Search Console-API is in deze omgeving niet
geconfigureerd. De rangschikking steunt daarom op bewezen koopmogelijkheden en
op de omvang van de gedocumenteerde onderdelenlijst, niet op een zoekvraag.

## 2. Nieuwe Duitse sitemap-URL's — 154

`/de/sitemap.xml` groeit van **143 naar 297 URL's** (3 vaste pagina's + 2 per
model). Elke nieuwe URL geeft lokaal HTTP 200, is `index, follow`, heeft een
self-canonical en wederzijdse hreflang (`de-DE`, `nl-NL`, `x-default`) met de
Nederlandse tweeling. Alle 77 nieuwe modelpagina's linken minstens twee
verwante modellen.

## 3. Extra zichtbare Amazon.de-onderdelen — +215

Gemeten met dezelfde rendering en dezelfde poort als de pagina's zelf
(`scripts/de13_publication_audit.mjs`):

| | voor | na |
| --- | --- | --- |
| Gepubliceerde Duitse modellen | 70 | **147** |
| Gedocumenteerde onderdelen op die pagina's | 5.056 | **7.186** |
| Onderdelen met een directe Duitse koopoptie | 1.782 | **2.045** |
| waarvan Amazon.de | 1.061 | **1.276** |
| waarvan eBay.de | 842 | **893** |
| DE-11-bewijzen op een gepubliceerde pagina | 271 | **486** |

De 77 pagina's bevatten samen 686 onderdelen met een Amazon.de-knop. Daarvan
hadden 471 al een Duitse koopoptie op een van de 70 eerdere pagina's; **215**
onderdelen krijgen voor het eerst een directe Amazon.de-knop.

## 4. Extra zichtbare eBay.de-onderdelen — +51

Van 842 naar **893**. De batch bevat 501 onderdelen met een eBay.de-aanbieding;
51 daarvan waren nog niet eerder op een Duitse pagina zichtbaar.

## 5. Onderdelen met hun eerste Duitse directe koopmogelijkheid — 263

263 onderdelen op de nieuwe pagina's hadden vóór DE-13 geen enkele directe Duitse
koopknop (Amazon.de noch eBay.de). Alle 77 nieuwe pagina's tonen minstens één
directe Duitse koopknop; geen pagina valt terug op alleen zoeklinks.

## 6. Resterende DE-11-onderdelen buiten de gepubliceerde catalogus — 387

Van de 873 bewezen DE-11-onderdelen zijn er nu **486** zichtbaar (was 271).
Buiten de catalogus blijven 387 onderdelen:

- **281** onderdelen hebben geen gedocumenteerde modelrelatie (zie punt 7);
- **106** onderdelen horen bij 76 modellen die buiten de batch vallen:
  64 modellen onder de drempel (te weinig onderdelen of te weinig Duitse
  aanbiedingen) en 12 `EVIDENCE_STORE_LINKED`-modellen (sitemap-vrijgestelde
  Nederlandse tweeling).

Deze modellen zijn de logische volgende batch zodra ze meer bewijs krijgen.

## 7. Nieuw bewezen model-onderdeelrelaties — 0

`scripts/de13_coverage_completion.mjs` heeft de 281 onderdelen zonder
gedocumenteerde onderdelenlijst onderzocht in de bestaande kennisbank:

| Uitkomst | Aantal | Betekenis |
| --- | --- | --- |
| `PROVEN_FITMENT` | **127** | De kennisbank heeft een fitment op een echt machinemodel, maar zonder opgeloste diagramsectie, dus het onderdeel staat niet in de onderdelenlijst van dat model. |
| `FITMENT_WITHOUT_MACHINE_MODEL` | **100** | Het fitment wijst alleen op een accessoire-record (bijv. maaikop of zaagbladset), niet op een machine. |
| `NEEDS_EVIDENCE` | **54** | Geen enkele relatie in de kennisbank. |
| `CONFLICTING_EVIDENCE` | **0** | Geen historische foutmatch op deze nummers. |

Er is **geen nieuwe relatie geclaimd**. Een fitment zonder sectie is geen bewijs
dat het onderdeel in de gedocumenteerde onderdelenlijst van dat model hoort; het
zou de catalogus stilzwijgend uitbreiden. Alle 281 blijven dus buiten de
modelcatalogus.

Wel is de Duitstalige onderdeelnummerszoekfunctie gecontroleerd en bruikbaar
gemaakt:

- `/de/seriennummer/?nr=<11 cijfers>` herkent een onderdeelnummer en linkt naar
  `/de/ersatzteil/<nummer>/` (getest voor drie van de 281 nummers).
- Die onderdeelpagina geeft HTTP 200, toont de Duitse koopopties en noemt
  **alleen** modellen die de kennisbank als fitment noemt.
- Een fout in de Duitse onderdeelpagina is hersteld: de compatibiliteitslijst
  zocht op een publicatie-slug die de kennisbank nooit levert, waardoor geen
  enkel bevestigd model werd getoond. Nu matcht de pagina op `model_id` en
  `model_name`, met alleen gepubliceerde Duitse modellen als link. Voorbeeld:
  `1123 400 1207` linkt naar MS 210, MS 230 en MS 250.
- De onderdeelpagina's staan niet in de sitemap; ze zijn bereikbaar via de
  decoder en de zoekfunctie. Dat is een bewuste keuze: duizenden
  onderdeel-URL's zouden de Duitse sitemap laten vollopen met pagina's zonder
  eigen modelcontext.

## 8. Alternatieve ASIN's succesvol door Two-Gate — 0

`scripts/de13_alternative_evidence.mjs` heeft de 209 kandidaten van DE-11
opnieuw beoordeeld en daarbij 836 niet-marketplace-bestanden uit `data/`
doorzocht op de exacte ASIN:

- 14 staan al in het register en behouden hun eigen status;
- **0** kandidaten hebben een onafhankelijke bron die de ASIN samen met het
  onderdeelnummer noemt;
- 195 blijven `NEEDS_EVIDENCE` met status `ASIN_IDENTITY_UNVERIFIED`.

Een Amazon-titel die het onderdeelnummer noemt blijft een verkoopclaim. Zonder
onafhankelijke bron voor precies die ASIN is activering niet toegestaan; er is
niets geactiveerd.

## 9. Werkelijk vernieuwde Amazon-verzendbewijzen — 39

Eerste begrensde batch, echt gemeten in de cloud-browser met Duitse
afleverlocatie (10115 Berlin), dezelfde geautoriseerde methode als DE-10:

- 40 ASIN's gemeten, **39** met Duits leveringsbewijs;
- 39 bewijzen vernieuwd: hun vervaldatum verschoof van 6 januari 2027 naar
  10 januari 2027;
- 1 ASIN zonder leveringsbewijs hield zijn oude bewijs (fail closed);
- 0 Nederlandse records gewijzigd, 0 statussen gewijzigd, 0 records toegevoegd
  of verwijderd.

Uitvoer: `data/affiliate/de13_evidence_raw.json` (metingen),
`data/affiliate/de13_refresh_report.json` (toepassing).

## 10. Resterend aantal bewijzen dat vóór de vervaldatum aandacht vraagt — 1.630

`npm run plan:de13-evidence` (`scripts/de13_evidence_renewal.mjs --plan`) rekent
per dag uit wat er moet gebeuren. Stand na de batch:

| Vervaldatum | Bewijzen | Dagen te gaan | Nodig per dag |
| --- | --- | --- | --- |
| 6 januari 2027 | 614 | 27 | 23 |
| 9 januari 2027 | 142 | 30 | 5 |
| 10 januari 2027 | 913 | 31 | 30 |

In totaal moeten 1.669 bewijzen vóór 6 januari opnieuw gemeten zijn: ongeveer
**65 per dag**. De 39 vernieuwde bewijzen zijn daarvan af. De batch is
herstartbaar: `scripts/de13_evidence_batch.cjs` slaat ASIN's over die in het
DE-13-ledger al een Duits bewijs hebben, en `scripts/amazon_de_refresh.mjs`
schrijft alleen wat een geaccepteerde meting heeft.

## 11. Verklaring van het verschil 267 versus 271

Het cijfer 267 is niet reproduceerbaar uit het register. Het DE-12-rapport zelf
noemt geen 267; de tabel toont +271. De record-level herrekening
(`buildDe12Reconciliation`) geeft:

- de 27 DE-12-pagina's bevatten **457** onderdelen met een directe
  Amazon.de-knop;
- **186** daarvan hadden die knop al op een van de 43 eerdere pagina's;
- **271** onderdelen zijn dus nieuw op het Duitse Amazon.de-vlak:
  790 + 271 = 1.061. Dat is de enige set-definitie die de stand verklaart.

Andere definities leveren andere getallen op, geen 267:

| Definitie | Waarde |
| --- | --- |
| Nieuwe unieke Amazon.de-onderdelen | 271 |
| Groei van de Amazon.de-set | 271 |
| Knopinstanties (gedeeld onderdeel per pagina geteld) | 1.502 |
| Eerste Duitse koopoptie, ongeacht kanaal | 378 |
| DE-11-bewijzen op een gepubliceerde pagina | 271 |

Een telling van 267 kan alleen ontstaan door een andere, niet-gedocumenteerde
telwijze (bijvoorbeeld een meting van vóór de laatste drie modellen van de
batch). De gegevens zijn niet aangepast om een getal passend te maken; het
rapport noemt nu de definitie bij elk cijfer.

## 12. Behoud van Nederlandse SEO en affiliates

- `/sitemap-nl.xml` bevat **4.333 URL's**, geen enkele `/de/`-URL. De Nederlandse
  sitemap is niet veranderd.
- Alle Duitse pagina's gebruiken `tag=srihldecode00-21`; geen Nederlandse tag en
  geen Amazon.nl-link op een Duitse pagina.
- De Nederlandse pagina's geven HTTP 200, houden hun eigen canonical en
  hreflang, en hun Amazon.nl-link.
- 2.557 onderdelen hebben nu een directe Duitse koopoptie; de Nederlandse
  aanbiedingen zijn niet gewijzigd (0 gewijzigde NL-records in de
  verversingsrun).
- De Nederlandse onderdeelpagina's en de onderdeelnummerszoekfunctie zijn niet
  gewijzigd.

## Technische controle

- `npm run test:de13` (`tests/de13_german_coverage.test.js`): 14 checks groen.
- `npm run test:de12`: groen na het bijwerken van de catalogusverwachting.
- `npm run test:gate`, `wave6_commercial_and_integrity`: groen.
- `npm run audit:de13`: analyses en publicatiemeting opnieuw uitgevoerd.
- Productiemeting: `npm run verify:de13` (zie §13).

## 13. Productiemeting

Gemeten op productiecommit **d246854** met `npm run verify:de13`
(`data/affiliate/de13_production_verification.json`): **24 van 24 checks
groen**.

- 12 nieuwe modelpagina's en 12 nieuwe onderdelenpagina's: HTTP 200, geen
  redirect, `index, follow`, self-canonical, wederzijdse hreflang met de
  Nederlandse tweeling, één H1 met de machinenaam, minstens twee verwante
  modellen.
- 462 directe Amazon.de-links met `tag=srihldecode00-21` en 2.575 eBay.de-links
  op de 12 onderdelenpagina's. Geen Nederlandse tag en geen Amazon.nl-link.
- 6 onderdeelnummerspagina's uit de 281: HTTP 200, een directe Duitse koopoptie,
  en de compatibiliteitslijst noemt alleen bewezen modellen
  (`1123 400 1207` → MS 210, MS 230, MS 250; `0000 930 2246` → geen
  machineclaim).
- `/de/sitemap.xml`: 297 URL's, alleen `/de/`-paden, alle steekproefpagina's
  erin. `/sitemap-nl.xml`: 4.333 URL's, 0 `/de/`-URL's.
- Nederlandse pagina's (`/`, `/kettingzagen/ms-880/`, `/kettingzagen/ms-170/`):
  HTTP 200 met Nederlandse tag en Amazon.nl-link.

Mobiel (390 px, cloud-browser) op productie:

- `/de/kettingzagen/ms-880/ersatzteile/`: 49 Amazon.de- en 38 eBay.de-knoppen,
  knophoogte 44 px, geen horizontale overflow, "Lieferung nach Deutschland
  bestätigt" zichtbaar, 276 onderdeelrijen.
- `/de/ersatzteil/11234001207/`: 1 directe Amazon.de-knop, compatibele modellen
  MS 210, MS 230 en MS 250 gelinkt, geen overflow.

Schermafbeeldingen: `artifacts/de13-production-ms-880-mobile.png`,
`artifacts/de13-production-ms-880-buttons-mobile.png` (kooprijen met
"Bestätigte Kompatibilität", "Lieferung nach Deutschland bestätigt" en twee
koopknoppen), `artifacts/de13-production-part-compat-mobile.png` en
`artifacts/de13-production-part-11234001207-mobile.png`.

## Wat bewust niet is gedaan

- Geen nieuwe model-onderdeelrelatie gepubliceerd (punt 7).
- Geen alternatieve ASIN geactiveerd zonder onafhankelijke bron (punt 8).
- Geen aanbodgegeven aangepast om een statistiek kloppend te maken (punt 11).
- Geen `EVIDENCE_STORE_LINKED`-model in de batch.
- Geen Nederlandse pagina, sitemap-URL of aanbieding gewijzigd.
