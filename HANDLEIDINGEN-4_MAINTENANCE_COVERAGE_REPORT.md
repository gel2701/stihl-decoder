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
- Bewezen extra onderdelen boven de onderdeelcap (11 NL-modellen, o.a. HTA 135, MS 201 T, MS 261, MS 271) staan in een standaard gesloten `<details data-maintenance-more="true">` met een 44px-summary en dezelfde bewezen OEM-links en directe marktknoppen. Extra items boven de itemcap en extra intervallen boven de intervalcap gebruiken dezelfde uitklap; de functionaliteit is future-proof aanwezig.
- Geen extra JavaScript of externe requests: de uitklap gebruikt native HTML `<details>`, wat de mobiele laadtijd en 44px-knoppen intact houdt.

### 11. Productieverificatie en behoud van bestaande affiliates

Lokaal afgerond:
- Gerichte suite `tests/handleidingen3_maintenance_commerce.test.js`: **8/8** groen (incl. nieuwe HANDLEIDINGEN-4-test voor dekking, brandstoffilters, kettingtype, details, varianten en DE-markten).
- `tests/official_stihl_manuals.test.js`: **18/18** groen.
- `npm run test:gate`: **7/7** groen.
- Extractie/build reproduceerbaar met vaste CLI-opties; syntaxcontrole `node --check` en `git diff --check` groen.

Productieverificatie na deploy (read-only script `scripts/handleidingen4_production_verify.mjs`, 32 NL+DE-modellen over alle zes categorieën, inclusief NL-only FS 131 en HTA 135, 044 NEEDS_EVIDENCE, paspoort-API variant/onbevestigd, mobiele Playwright-controles voor modelpagina's, uitklap en machinegarage NL/DE, en affiliatebaseline vóór/na) wordt hieronder bijgewerkt na de Render-deploy.

### 12. Bestanden en afbakening

Gewijzigd: `scripts/handleidingen3_extract_maintenance.mjs`, `scripts/handleidingen3_build_maintenance_commerce.mjs`, `data/official_maintenance_extraction.json`, `data/maintenance_commerce.json`, `src/data/maintenanceCommerce.js`, `src/components/MaintenanceParts.js`, `tests/handleidingen3_maintenance_commerce.test.js`. Nieuw: `scripts/handleidingen4_inventory.mjs`, `scripts/handleidingen4_production_verify.mjs`, dit rapport. Ongewijzigd: affiliate-registers, Two-Gate, tags, ACTIVE-status, SEO-canonicals, catalogus, fitments en bestaande technische gegevens. Geen Codex-review en geen herarchitectuur.
