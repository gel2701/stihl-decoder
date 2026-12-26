# HANDLEIDINGEN-4 — Maintenance Coverage Expansion

Datum: 26 december 2026
Basis: applicatiecommit `c86a4661` (HANDLEIDINGEN-3), documentatiecommit `0f352857`
Branch: `feat/handleidingen-4-maintenance-coverage`

## Samenvatting

De bewezen onderhoudsdekking uit officiële STIHL-handleidingen is uitgebreid van **45 naar 130 modelpagina's** (+85 modellen) over alle zes machinecategorieën. Het aantal bewezen model-onderdeelrelaties groeit van **166 naar 363** (+197), het aantal unieke bewezen onderdelen van **51 naar 80** (+29) en het aantal unieke onderdelen met een bestaande ACTIVE-aanbieding van **36 naar 57** (+21). Bestaande affiliate-registers zijn niet gewijzigd: **0 nieuwe ACTIVE-aanbiedingen**; de bestaande 19.023 ACTIVE-aanbiedingen en 8.436 unieke koopbare onderdelen blijven de enige bron voor koopknoppen.

Er zijn geen onbewezen onderdeelkoppelingen, zoekfallbacks of nieuwe technische specs gepubliceerd. Legacy-only modellen met gescande PDF's zonder tekstlaag blijven expliciet NEEDS_EVIDENCE. Alle 68 bestaande tegenstrijdige kandidaten zijn afzonderlijk behouden; er was geen brongebonden oplossing die zonder technische wijziging kon worden toegepast.

## 1. Modellen met onderhoudsinformatie vóór en na

| Onderdeel | Vóór | Na | Delta |
| --- | ---: | ---: | ---: |
| Modelpagina's in de officiële handleidingsregistry | 249 | 249 | 0 |
| Modellen met gepubliceerde onderhoudssectie (NL) | 45 | **130** | **+85** |
| Modellen met onderhoudssectie op DE-modelpagina's (DE-publicatiegate) | 38 | **76** | **+38** |
| Modellen met bewezen onderdeelkoppeling | 43 | **111** | **+68** |
| Moderne modellen met officiële handleiding zonder publicatie | 129 onbesproken + 1 modern overgeslagen | **45** (39 geen tekstsectie, 6 geen publiceerbaar item) | **−85** |
| Legacy-only pagina's zonder tekstlaag (gescande PDF) | 69 onbesproken + 5 expliciet overgeslagen | **69 onbesproken + 5 expliciet overgeslagen** | 0 |
| Onderhoudsitems totaal | 112 | **333** | **+221** |
| Items met bewezen onderdeel | 102 | **272** | **+170** |
| Items alleen specificatie (`SPEC_ONLY`) | 10 | **61** | **+51** |
| Bewezen model-onderdeelrelaties | 166 | **363** | **+197** |
| Unieke bewezen STIHL-onderdelen | 51 | **80** | **+29** |
| Onderhoudsintervallen met expliciete uren | 82 | **203** | **+121** |
| Unieke offer-snapshot-aanbiedingen bereikbaar via bewezen onderdelen | 60 | **97** | **+37** |

Verdeling naar categorie (gepubliceerde modellen, vóór → na): kettingzagen 31 → 48, bosmaaiers 10 → 40, heggenscharen 2 → 17, bladblazers 2 → 17, nevelspuiten 0 → 4, doorslijpers 0 → 4.

Extractie: `data/official_maintenance_extraction.json` gaat van 51 naar 180 doelmodellen (175 moderne pagina's + 5 legacy-referentiemodellen 044/017/021/023/025), 38 → 139 unieke officiële documenten, 309 → 774 maintenance-tasks, 62 → 214 maaikoppen, 49 → 129 snijmessen en 0 → 201 goedgekeurde kettingtypes uit de handleiding. Alle 69 niet-geëvalueerde legacy-only pagina's zijn gescande PDF's zonder tekstlaag (steekproef 7 modellen: 0 teksttekens over 39–211 pagina's); de vijf eerder geëvalueerde legacy-modellen blijven vastgelegd als `NO_TEXT_MAINTENANCE_SECTION`.

### 2. Nieuwe bewezen onderhoudsitems

| Item | Modellen vóór | Modellen na | Nieuw |
| --- | ---: | ---: | ---: |
| Bougie (`spark_plug`) | 43 | 109 | +66 |
| Luchtfilter (`air_filter`) | 39 | 86 | +47 |
| Brandstoffilter/aanzuigkop (`fuel_filter`) | 1 | 73 | +72 |
| Smering (`lubrication`) | 4 | 22 | +18 |
| Maaikop (`mowing_head`) | 3 | 7 | +4 |
| Zaagblad (`guide_bar`) | 15 | 22 | +7 |
| Zaagketting (`chain`) | 3 | 5 | +2 |
| Snijmessen (`cutting_blade`) | 2 | 4 | +2 |

Elk item behoudt het exacte document, de taal, de revisie, het paginanummer en de directe officiële PDF-paginlink. Nieuwe headings en goedgekeurde-combinatiepatronen ontsluiten de moderne handleidingen; air-filterhuizen/sets en onterechte bougie-waarschuwingstekst blijven uitgesloten.

### 3. Nieuwe model-onderdeelrelaties

- **363** bewezen relaties (was 166), opgebouwd uit bestaande officiële fitments, supersessions binnen bestaande scope en handleidingsbewijs. Geen enkel onderdeelnummer is uit een vergelijkbaar model overgenomen.
- **29** nieuwe unieke onderdelen, alle bestaand in de canonieke catalogus van 18.480 onderdelen; fitments (181.394) zijn ongewijzigd.
- Nieuwe brongebonden matches: brandstoffilters alleen wanneer catalogusmetadata expliciet fuel noemt (`00003503500`, `00003503502`, `00003503518`; bestaand `00003503504`), en de officieel goedgekeurde kettingtypecode `61 PMM3` uit HT 135 pagina 103 voor `36100020039` (zonder pitch/gauge-tegenspraak).
- Kwaliteit: 272 items met bewezen onderdeel, 61 spec-only; 80 NEEDS_EVIDENCE-kandidaten en 83 tegenstrijdige kandidaten blijven buiten publicatie.

### 4. Extra zichtbare NL- en DE-koopknoppen

Lokale render van alle gepubliceerde pagina's met de bestaande offer-snapshot (before/after, dezelfde componenten en marktvalidatie):

| Markt | Modellen met sectie vóór → na | Koopknoppen vóór → na | Modellen met minstens één koopknop na |
| --- | --- | --- | --- |
| NL | 45 → **130** | 125 → **301** (+176) | 107 / 130 |
| DE (DE-publicatiegate) | 38 → **76** | 61 → **159** (+98) | 72 / 76 |

- Alle knoppen zijn directe aanbiedingen uit de bestaande ACTIVE-registry, met `rel="sponsored nofollow noopener"`, de bestaande tags (`amazon.nl=srihldecoder2-21`, `amazon.de=srihldecode00-21`), marktpartitie en minimaal 44 px.
- Geen zoekfallback in de sectie; geen leveringsclaims; DE-pagina's tonen uitsluitend amazon.de/ebay.de.
- In productie kunnen meer live ACTIVE-aanbiedingen beschikbaar zijn dan in de conservatieve snapshot; de productieverificatie toetst elke getoonde knop dynamisch tegen de markt en herkomst.

### 5. Extra unieke direct koopbare onderdelen

| Maat | Vóór | Na |
| --- | ---: | ---: |
| Snapshot: unieke onderdelen met aanbieding NL | 30 | **49** |
| Snapshot: unieke onderdelen met aanbieding DE | 29 | **47** |
| Snapshot: unie met aanbieding NL of DE | 36 | **57** (+21) |
| Gerenderd op NL-pagina's met directe knop | 30 | **49** |
| Gerenderd op DE-pagina's (DE-gate) met directe knop | 26 | **43** |
| Gerenderd bereikbaar, unie NL+DE | 36 | **56** (+20) |

Eén snapshot-onderdeel (`48517106056`, alleen DE-aanbieding) staat op HSA 86, een model zonder DE-publicatie; het blijft daarom buiten de DE-gate.

### 6. Nieuwe ACTIVE Amazon- en eBay-aanbiedingen

**0 nieuwe ACTIVE-aanbiedingen.** `data/affiliate/verified_amazon_registry.json` en `data/affiliate/ebay_offers.json` zijn niet gewijzigd; Two-Gate, tags, leveringsvoorwaarden en ACTIVE-status zijn niet aangepast. `npm run test:gate` is 7/7 groen. De vastgelegde productiebaseline vóór release is **19.023 ACTIVE-aanbiedingen / 8.436 unieke koopbare onderdelen**.

### 7. Opgeloste NEEDS_EVIDENCE-kandidaten

- **35 bestaande NEEDS_EVIDENCE-kandidaten opgelost**, alle in de categorie brandstoffilter/zuigkop: de generieke naam "Zuigkop" is alleen opgelost wanneer de catalogusmetadata expliciet brandstoffilter-evidence geeft (`PROVEN_MODEL_FITMENT_WITH_CATALOG_FUEL_FILTER_EVIDENCE`). Voorbeelden: `00003503500` (MS 170/180/230/210/181/211/200-T), `00003503502` (FS/HT/BR-modellen), `00003503518` (MS 231/251/261 C-M/271/291/311/391/362 C-M/200-T en MS 400/MS 881).
- De overige 47 bestaande kandidaten blijven NEEDS_EVIDENCE (generieke zuigkop/fuel zonder catalogusbewijs en generieke bougiespecificaties).
- Door de 85 nieuwe modellen komen 33 nieuwe kandidaten binnen (22 brandstoffilter, 11 bougie); totaal blijft daardoor **80 NEEDS_EVIDENCE** (was 82). Geen kandidaten zijn stilzwijgend goedgekeurd.
- Spec-opschoning (trailing taalmarkering/footerruis) verbetert bestaande bougiespecificaties zonder technische waarde te verzinnen.

### 8. Opgeloste conflicten

- Alle **68 bestaande tegenstrijdige kandidaten** zijn afzonderlijk onderzocht en **0 zijn opgelost**: er was geen brongebonden oplossing die de bestaande technische gegevens aantoonbaar corrigeert. Alle 68 blijven behouden en buiten publicatie; bestaande technische gegevens zijn niet gewijzigd.
- Door de nieuwe modellen komen 15 nieuwe tegenstrijdigheden binnen; totaal **83** (bougie 41, zaagblad 30, maaikop 7, zaagketting 5).

### 9. Verbeteringen aan machinepaspoort en machinegarage

- `buildMaintenancePassportData` levert nu de juiste categoriegebonden `model_href` voor NL (`/{categorie}/{slug}/`) én DE (`/de/{categorie}/{slug}/`), zodat de link vanuit paspoort en garage niet meer naar het oude `/stihl/...`-pad wijst.
- Machinegarage (NL `/stihl-paspoort/` en DE `/de/maschinenpass/`) gebruikt dezelfde onderhoudsbron via de bestaande model-intelligence API, met model- en uitvoeringscontrole, bewijsstatus, paginanlinks, onzekerheidsnotities en 44px-knoppen; het machinegarage-detail toont alle bewezen onderdelen uit de payload en linkt naar de volledige sectie op de modelpagina.
- Gedeeld paspoort en API behouden de variantregels: HS 82 R zonder bevestigde uitvoering toont alleen modelbrede items en een expliciete onzekerheidsmelding; met bevestigde uitvoering `R` verschijnen de uitvoeringsgebonden bougie en messenset. MS 400 C-M toont uitvoeringsgebonden onderdelen op de modelpagina en houdt ze weg bij een onbevestigde/onbekende variant.
- Een handleiding bevestigt nooit individueel bouwjaar, serienummer of eigendom; de bestaande modelscope-notitie blijft zichtbaar in paspoort en garage.

### 10. Presentatie en compacte uitklap

- Primaire sectie blijft compact: maximaal 5 items, maximaal 3 onderdelen per item en maximaal 4 intervallen.
- Bewezen extra gegevens boven de caps staan in een standaard gesloten `<details data-maintenance-more="true">` met een 44px-summary. Lokaal (snapshot) hebben 11 NL-modellen zo'n blok; in productie (met live aanbiedingen) MS 271 en MS 201 T (NL+DE). Extra onderdelen tonen dezelfde bewezen OEM-links en uitsluitend directe marktknoppen wanneer een aanbieding bestaat (MS 271 extra bougie-onderdelen zijn OEM-only); extra items en extra intervallen gebruiken dezelfde uitklap en de functionaliteit is future-proof aanwezig.
- Geen extra JavaScript of externe requests: de uitklap gebruikt native HTML `<details>`, wat de mobiele laadtijd en 44px-knoppen intact houdt.

### 11. Productieverificatie en behoud van bestaande affiliates

Lokaal afgerond:
- Gerichte suite `tests/handleidingen3_maintenance_commerce.test.js`: **8/8** groen (incl. nieuwe HANDLEIDINGEN-4-test voor dekking, brandstoffilters, kettingtype, details, varianten en DE-markten).
- `tests/official_stihl_manuals.test.js`: **18/18** groen.
- `npm run test:gate`: **7/7** groen.
- Extractie/build reproduceerbaar met vaste CLI-opties; syntaxcontrole `node --check` en `git diff --check` groen.

Productieverificatie na deploy (read-only `scripts/handleidingen4_production_verify.mjs`, productiecommit `70d6f53dcd09847a7c83a49efc80d77e79185afb`, deployed `2026-12-26T05:04:27.760Z`, environment production, database connected/persistent schema 4): **616/616 checks groen, 0 mislukt**.

- **32 NL + 32 DE-modellen** over alle zes categorieën (kettingzagen 10, bosmaaiers 8, bladblazers 6, heggenscharen 4, doorslijpers 3, nevelspuiten 1), plus NL-only FS 131, HTA 135 en 044.
- Op de 32 verificatiemodellen: **191 NL-koopknoppen** en **131 DE-koopknoppen**, 45 zichtbare bewezen onderdelen en 42 unieke onderdelen met directe koopknop. Alle knoppen marktgebonden (NL alleen amazon.nl/ebay.nl, DE alleen amazon.de/ebay.de), met bestaande tag, `rel="sponsored nofollow noopener"` en minstens 44 px; geen zoekfallback of leveringsclaim.
- Nieuw bewezen secties in productie bevestigd voor o.a. MS 881 (brandstoffilter `00003503518` direct in NL en DE), MS 400 (uitvoeringsgebonden onderdeel), HT 135 (goedgekeurd kettingtype `61PMM3` → `36100020039`), MS 271/MS 201 T (compacte uitklap met extra bewezen OEM-onderdelen), HTA 135 (zaagbladitem) en DE-modellen MS 881/TS 420/BR 600/BR 430. FS 131 en HTA 135 NL-only blijven correct; 044 heeft geen verzonnen sectie en blijft NEEDS_EVIDENCE.
- Uitklap in productie: gesloten `<details data-maintenance-more="true">` met 44px-summary op MS 271 en MS 201 T (NL+DE); bij MS 271 toont de uitgeklapte lijst 2 extra bewezen bougie-onderdelen (`00004007029`, `00004007030`) als OEM-link zonder directe aanbieding (geen aanbieding beschikbaar) — de primaire 3 onderdelen per item houden hun directe marktknoppen.
- Variantcontrole via paspoort-API bevestigd: HS 82 R zonder variant alleen modelbrede items + onzekerheidsmelding; met variant `R` uitvoeringsgebonden bougie/messenset; onbevestigde variant verbergt uitvoeringsgebonden items; 044 geeft `available:false`. NL/DE `model_href` is categoriegebonden (`/kettingzagen/ms-170/`, `/de/kettingzagen/ms-230/`).
- Mobiele Playwright-controles (390px/360px) groen op NL MS 881/MS 271/FS 131, DE MS 881/BR 600/HS 82 R en machinegarage NL MS 261 C-M (13 knoppen) en DE MS 230 (9 knoppen): minstens 44px knoppen, 0 horizontale overflow, 0 page-errors, 0 externe affiliateverzoeken, uitklap opent op MS 271 met 2 extra onderdelen, garage toont de juiste categoriegebonden modellink en modelscope-notitie. Bestaande SEO-canonicals, officiële-handleidingblokken en bestaande affiliateknoppen buiten de sectie blijven op alle 64 pagina's aanwezig.
- **Affiliatebaseline vóór/na exact gelijk: 19.023 ACTIVE-aanbiedingen / 8.436 unieke koopbare onderdelen (0 nieuwe aanbiedingen).**
- CI 10/10 groen op head `c503fa03` (`quality-gate`, 6× `node-contract-shard`, `node-contract-tests`, `trust-audit`, `browser-e2e`); PR #531 squash-gemerged als `70d6f53dcd09847a7c83a49efc80d77e79185afb`. De verificatiescript-aanpassingen (attribuutvolgorde handleidingsankers en werkelijke productie-uitklapverwachting) zijn read-only tooling en staan in de aansluitende docs-PR; geen wijziging aan productiecode of data.

### 12. Bestanden en afbakening

Gewijzigd: `scripts/handleidingen3_extract_maintenance.mjs`, `scripts/handleidingen3_build_maintenance_commerce.mjs`, `data/official_maintenance_extraction.json`, `data/maintenance_commerce.json`, `src/data/maintenanceCommerce.js`, `src/components/MaintenanceParts.js`, `tests/handleidingen3_maintenance_commerce.test.js`. Nieuw: `scripts/handleidingen4_inventory.mjs`, `scripts/handleidingen4_production_verify.mjs`, dit rapport. Ongewijzigd: affiliate-registers, Two-Gate, tags, ACTIVE-status, SEO-canonicals, catalogus, fitments en bestaande technische gegevens. Geen Codex-review en geen herarchitectuur.
