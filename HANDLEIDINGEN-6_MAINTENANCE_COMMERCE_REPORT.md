# HANDLEIDINGEN-6 — Schaal bewezen onderhoudskooproutes op

Datum: 27 december 2026
Basis: productiecommit `0321bddb` (Wave 10P, parallel aan H6) / H5-erfenis `9fe608f5`
Branch: `feat/handleidingen-6-maintenance-commerce-scale`
PR: #545

## Samenvatting

De bewezen HANDLEIDINGEN-5-pijplijn is uitgebreid van de oorspronkelijke **80** onderhoudsonderdelen naar de volledige onderhoudscatalogus met bewezen model-fitments. In totaal zijn **96 ontbrekende kooproutes** onderzocht: alle 8 resterende routes van de 80 basisonderdelen plus **88** onderhoudsonderdelen buiten de oorspronkelijke 80 met canonieke fitments.

Via de bestaande Two-Gate-pijplijn en gerichte live eBay-controles zijn **50 nieuwe ACTIVE eBay-aanbiedingen** add-only geïmporteerd voor **37 onderhoudsonderdelen**. De productiemeting toont netto **+46 ACTIVE** (19.146 → 19.192; alle 50 nieuwe aanbiedingen zijn live op productiepagina's geverifieerd; 4 rijen vielen samen met bestaande ACTIVE-runtime-rijen die add-only met nieuwe marktdekking zijn bijgewerkt):

- **4 nieuwe unieke koopbare onderdelen**: `42267106058` (NL), `42307106051` (DE), `42377106055` (DE) en `11421410900` (NL+DE).
- **33 bestaande NL-only onderhoudsonderdelen** kregen een **DE-kooproute** (samen 45 extra DE-aanbiedingen).
- **36 onderdelen kregen extra DE-dekking** (3 nieuwe zero-buy-onderdelen met DE + 33 bestaande NL-only onderdelen); **2 onderdelen kregen NL-dekking** (`42267106058`, `11421410900`).
- **0 nieuwe Amazon-aanbiedingen**: geen bestaande niet-ACTIVE ASIN voldeed aan de volledige Two-Gate en live Amazon-controle was niet mogelijk zonder Creators API-referenties; alle bestaande Amazon-statussen zijn ongewijzigd.
- **0 verlies van bewezen aanbod**: alle bestaande ACTIVE-aanbiedingen, buyable parts, leveringsmarkten en marktplaatsen zijn behouden.
- **5 zero-buy-onderdelen + `30030006817` DE-route** blijven niet activeerbaar; de concrete redenen staan in §5.
- **API-verbruik**: 670 Browse-calls (570 search + 100 get_item), quotum 2.690 → 2.020 (reserve 400), 0× HTTP 429; **13,4 calls per nieuwe aanbieding** en **167,5 calls per nieuw uniek koopbaar onderdeel**.

## 1. Betrouwbare nulmeting en scope

De opdracht startte op de H5-productiebaseline: **19.139 ACTIVE** (Amazon 3.600 / eBay 15.539), **8.450 unieke koopbare onderdelen**, 80 bewezen onderhoudsonderdelen (NL 73 / DE 74 / beide 72 / unie 75 / zero-buy 5).

Tijdens de H6-werkzaamheden deployde een parallelle PR (#543, Wave 10P) naar productie op commit `0321bddb`. Die release voegde 7 ACTIVE-aanbiedingen en 5 unieke onderdelen toe (niet-onderhoudsgerelateerd: `48127106059`, `52027509001`, `52027533501`, `52027534001`, `52037578900`). De H6-nulmeting is daarom vastgelegd op de feitelijke productiestand direct vóór H6-deploy (`output/handleidingen-6/production_before.json`, commit `0321bddb`):

| Maat | Productie vóór H6-deploy (`0321bddb`) |
| --- | ---: |
| ACTIVE-aanbiedingen totaal | **19.146** |
| — Amazon | 3.600 |
| — eBay | 15.546 |
| Unieke koopbare onderdelen | **8.455** |
| — NL | 7.735 |
| — DE | 4.766 |
| — beide | 4.046 |
| Bewezen onderhoudsonderdelen (80) | NL 73 / DE 74 / beide 72 / unie 75 / zero-buy 5 |

Onderzoeksscope voor H6: **168 onderhoudsonderdelen** = 80 bewezen H5-onderdelen + 88 canonieke onderhoudsonderdelen buiten de 80 (spark plugs, luchtfilters, brandstoffilters/zuigkoppen, zaagbladen, zaagkettingen, messensets en maaikoppen) met bewezen fitments uit `model_part_fitments` in `data/stihl_database.db`. Servicekits zijn bewust uitgesloten van deze single-part-uitbreiding zodat de kit/bundelregels niet worden versoepeld.

Vóór H6 was van deze 168 onderdelen **127** in minimaal één markt koopbaar (NL 122 / DE 77 / beide 72); **41** waren zero-buy. De 96 targets bestonden uit 8 resterende routes van de 80 (5 zero-buy, 1 NL-only, 2 DE-only) en 88 onderhoudsonderdelen buiten de 80 met minstens één ontbrekende markt.

Prioritering volgens de opdracht: (1) zero-buy, (2) NL-only/DE-only, (3) meerdere populaire modellen (fitmentaantal), (4) GSC-prioriteit (`output/phase119/gsc_priority.json`) en (5) bestaande NEEDS_EVIDENCE-kandidaten. De eerste query per onderdeel is altijd het exacte geformatteerde STIHL-onderdeelnummer; extra queries gebruiken alleen bestaande catalogusnamen, officiële packgroottes of bewezen modelnamen.

## 2. Hergebruik van bewijs en strikte gates

- **Officiële STIHL-handleidingen**: de 80 basisonderdelen gebruiken de bestaande bewezen document- en paginareferenties uit `data/maintenance_commerce.json`; de extra onderdelen gebruiken bestaande canonieke catalogusnaam en bewezen SQLite-fitments (geen nieuwe manual-extractie en geen hercontrole van betrouwbaar bewijs).
- **Bestaande aanbiedingen en kandidaten**: alle 3.579 Amazon-registerrecords en de bestaande eBay-archief-/evidence-registers zijn hergebruikt. Voor de 168 onderdelen bevat het Amazon-register 125 records over 68 onderdelen (108 ACTIVE, 17 niet-ACTIVE: 8 `INCORRECT_MATCH_CONFIRMED`, 4 `SUSPENDED`, 4 `RESEARCH_REQUIRED`, 1 `VERIFIED`). Geen daarvan is geforceerd geactiveerd.
- **Open NEEDS_EVIDENCE-ledger**: 1.286 open items over 723 onderdelen (ongewijzigd); bestaande onderhoudskandidaten zijn als prioriteit en querycontext gebruikt.
- **Geen wijziging aan Two-Gate, identiteits-, leverings- of autorisatieregels**. Van de 54 gemeten ACTIVE-kandidaten zijn er 50 geïmporteerd (3 al ACTIVE, 1 duplicaat van dezelfde verkoper overgeslagen); 0 gate-afwijzingen en 0 conflicten.
- **Officiële verpakkingshoeveelheden**: alleen bestaande packbewuste bundelcontrole en officiële manual-corroboratie zijn gebruikt; geen kit- of bundelregel versoepeld.

## 3. Onderzoek en nieuwe aanbiedingen

Alle 96 targets zijn live onderzocht via `EbayResumablePartSearch` met aparte checkpoints per onderdeel. Uitkomsten per checkpoint: **49 ACCEPT**, **15 REVIEW**, **24 REJECT**, **8 NO_LISTING_FOUND**; 1.332 kandidaten zijn afgewezen. Van de 49 ACCEPT-checkpoints leverden 37 onderdelen daadwerkelijk een ontbrekende markt op (50 offers); de overige 12 ACCEPT-checkpoints betroffen eBay.nl-aanbiedingen die wel naar DE verzenden maar geen geldige DE-marktaffiliate-URL hebben (`DE_AFFILIATE_URL_UNAVAILABLE`, bestaande gate) en dus geen DE-route kunnen activeren.

### 3.1 Vier nieuwe unieke koopbare onderdelen

| Onderdeel | Naam | Type | Modellen (fitments) | Vóór | Na | Nieuwe ACTIVE eBay-aanbiedingen |
| --- | --- | --- | --- | --- | --- | --- |
| `42267106058` | Blade Set 70 cm / 28" | cutting_blade | HS 72, HS 74, HS 76, HS 85 | geen | **NL** | 1× `EBAY_NL` (`v1\|397626398347\|0`), `EXACT_MPN` |
| `42307106051` | Blade (Set Of 2) | cutting_blade | HL 75, HL KM, HL KM 0, HL KM 30 | geen | **DE** | 1× `EBAY_DE` (`v1\|356116862665\|0`), `EXACT_MPN` |
| `42377106055` | Blade (Set Of 2) | cutting_blade | HS 86, HS 87, HSA 150 0 | geen | **DE** | 1× `EBAY_DE` (`v1\|376121137355\|0`), `EXACT_MPN` |
| `11421410900` | Air Filter Base | air_filter | MS 462 C-M | geen | **NL+DE** | 1× `EBAY_NL` (`v1\|860263365090\|0`) + 1× `EBAY_DE` (`v1\|820516716239\|0`), beide `EXACT_MPN` |

### 3.2 Uitbreiding per onderhoudstype

| Type | Onderdelen met nieuwe offer | Nieuwe ACTIVE offers | Waarvan NL-levering | Waarvan DE-levering |
| --- | ---: | ---: | ---: | ---: |
| Luchtfilters / filterbodems | 24 | 34 | 5 | 33 |
| Messensets / bladen | 5 | 6 | 3 | 5 |
| Brandstoffilters / zuigkoppen | 3 | 4 | 1 | 4 |
| Zaagbladen | 2 | 2 | 0 | 2 |
| Maaikoppen | 3 | 4 | 1 | 4 |
| **Totaal** | **37** | **50** | **10** | **48** |

Daarnaast kregen **33 bestaande NL-only onderhoudsonderdelen** een DE-route via 45 extra `EBAY_DE`-aanbiedingen: `00003503521`, `11066403801`, `11181201605`, `11211201618`, `11221201615`, `11231201651`, `11231240800`, `11251201600`, `11251201602`, `11251201607`, `11251201617`, `11371201601`, `11371201602`, `11371201605`, `11371201606`, `11371410902`, `11371410904`, `11431410901`, `11431410903`, `11461404400`, `11461404402`, `11471401202`, `30030029421`, `30060001513`, `40028202320`, `40037102126`, `40067102121`, `41481404400`, `42241401204`, `42307106052`, `42377106050`, `42503503501`, `46041410301`. Alle nieuwe rijen zijn `ACTIVE`; 49 offers zijn `EXACT_MPN`, 1 offer is `EXACT_PART_NUMBER_WITH_CORROBORATION` (`42241401204`, tweede aanbieding).

Import via `MeasuredOfferImporter` (productie-first, add-only): 54 gemeten → 50 toegevoegd, 0 bestaande rijen gewijzigd of verwijderd. H6-archief vóór merge: 13.068 → 13.118 ACTIVE. Na samenvoegen met de parallelle Wave 10P-toevoegingen (7 rijen) bevat het archief **13.125 ACTIVE** rijen; de volledige H5/Wave 10P-basis blijft ongewijzigd aanwezig. De H6-bewijsregistratie voegde 94 records toe (3.508 → 3.602 vóór merge; na merge 3.616 met Wave 10P) en werkte 6 bestaande records bij voor hergebruik; 0 records verwijderd.

## 4. Amazon.nl / Amazon.de

- **Nieuwe ACTIVE Amazon-aanbiedingen: 0.** Voor de 168 onderhoudsonderdelen zijn 125 bestaande registerrecords gecontroleerd; de 108 ACTIVE blijven ACTIVE, de 17 niet-ACTIVE blijven hun bestaande status houden (8 `INCORRECT_MATCH_CONFIRMED`, 4 `SUSPENDED` met 404, 4 `RESEARCH_REQUIRED` zonder ASIN-identiteitsbewijs, 1 `VERIFIED` zonder volledige activatie).
- Er zijn geen Amazon Creators API-referenties in de omgeving; nieuwe live Amazon-zoekopdrachten zijn daarom niet uitgevoerd. Bestaande alternatieve ASIN-kandidaten zijn niet geforceerd: zonder volledige Gate 1/Gate 2 en leveringsbewijs blijven zij `NEEDS_EVIDENCE` of `REJECTED`.
- De bestaande Amazon-aanbiedingen, tags (`srihldecoder2-21` NL / `srihldecode00-21` DE) en affiliate-links zijn ongewijzigd.

## 5. Gericht onderzoek resterende markttekorten

| Onderdeel | Tekort | H6-resultaat | Concrete reden niet activeerbaar |
| --- | --- | --- | --- |
| `00004007026` | zero-buy (ZK C 10, 40-pack) | 0 ACTIVE, 0 REVIEW, 19 REJECT | Alle 19 kandidaten hebben `PART_NUMBER_MISMATCH`; ook de 40x-listing (`v1\|306714358358\|0`) noemt het exacte canonieke onderdeelnummer niet en heeft geen geldige MPN-aspect. Blijft NEEDS_EVIDENCE. |
| `00004007028` | zero-buy (ZK H 10, 40-pack) | 0 ACTIVE, 0 REVIEW, 7 REJECT | 7 kandidaten `PART_NUMBER_MISMATCH` (2 daarnaast `BUNDLE_OR_KIT`); geen listing met exact onderdeelnummer en 40-pack-bewijs. |
| `00004007030` | zero-buy (ZK C 14, 40-pack) | 0 ACTIVE, 0 REVIEW, 5 REJECT | 5 kandidaten `PART_NUMBER_MISMATCH`; geen geldige 40-pack-listing. |
| `36100020039` | zero-buy (61 PMM3, HT 135) | 0 ACTIVE, 0 REVIEW, 12 REJECT | 12 kandidaten `PART_NUMBER_MISMATCH`/conflicterende nummers; gevonden kettingen zijn 61PMM3 44/50/52 of voor andere zaagmachines, niet 3610 002 0039. |
| `48127106062` | zero-buy (HSE 71 messenset) | 0 ACTIVE, 0 REVIEW, 1 REJECT | Eén kandidaat met conflicterend/ander onderdeelnummer; geen listing voor 4812 710 6062 gevonden. |
| `30030006817` | DE ontbreekt (NL-only) | 0 DE ACTIVE, 2 REVIEW, 8 REJECT | `v1\|306746162725\|0` haalt NL (al actief) en heeft DE-levering bevestigd, maar is een `ebay.nl`-listing zonder geldige DE-marktaffiliate-URL (`DE_AFFILIATE_URL_UNAVAILABLE`, `shipping_de_publishable=false`). De twee REVIEW-kandidaten (`v1\|287578327702\|0`, `v1\|405063858415\|0`) zijn titel-only zonder MPN/modelcorroboratie en missen eveneens DE-affiliate-URL. Geen `EBAY_DE`-listing gevonden. |
| `00004007027` | NL ontbreekt (DE-only) | 0 NL ACTIVE, 0 REVIEW, 12 REJECT | Alle 12 kandidaten `PART_NUMBER_MISMATCH`; DE-route blijft behouden. |
| `00004007029` | NL ontbreekt (DE-only) | 0 NL ACTIVE, 0 REVIEW, 4 REJECT | 4 kandidaten `PART_NUMBER_MISMATCH` (1 met `BUNDLE_OR_KIT`); DE-route blijft behouden. |

De 12 extra ACCEPT-checkpoints zonder import betreffen uitsluitend `EBAY_NL`-aanbiedingen voor NL-only onderdelen die wel naar DE verzenden maar om dezelfde bestaande reden (`DE_AFFILIATE_URL_UNAVAILABLE`) geen DE-kooproute mogen worden. Deze zijn niet geïmporteerd en blijven bewijsmatig gescheiden.

### Resterende NEEDS_EVIDENCE

- Open ledger: **1.286 items over 723 onderdelen**, ongewijzigd behouden.
- H6 live review-kandidaten: **270 unieke kandidaten over 57 onderdelen** in de checkpoints; 270 missen `LISTING_MPN` en `MODEL_COMPATIBILITY_CORROBORATION`, 213 missen `SHIPPING_TO_NL`; 183 hebben `DE_AFFILIATE_URL_UNAVAILABLE` en 12 missen `SHIPPING_TO_DE`. Geen daarvan is geïmporteerd.
- Bewezen onjuiste matches (1.332 afgewezen kandidaten, plus bestaande `INCORRECT_MATCH_CONFIRMED`-records) blijven afgewezen.

## 6. Productieverificatie na deploy

PR #545 is squash-gemerged als `02ccfe19bd8d6a24b9494c0cfc5c05db499659e5`; productie was live op 27-12-2026 01:33:24Z (`/api/version`: commit `02ccfe19`, production, database connected/persistent, schema 4). Een parallelle docs-PR #546 (alleen docs/output, geen aanbiedingsdata) deployde daarna `aa500a21da616701f499b6c01d5f36a1fbe4c4cd`; de read-only hermeting op `aa500a21` om 01:43–01:44Z gaf exact dezelfde totalen. De H6-data zijn dus live sinds `02ccfe19` en ongewijzigd bevestigd op `aa500a21`.

Read-only nameting: `node scripts/handleidingen6_production_measure.mjs --before output/handleidingen-6/production_before.json --out output/handleidingen-6/production_after.json` (exit 0). H5-rendersectiecontrole: `node scripts/handleidingen5_production_measure.mjs --out output/handleidingen-6/h5_maintenance_sections_after.json` (exit 0).

| Maat | Vóór (`0321bddb`, 01:20Z) | Na (`aa500a21`, 01:44Z) | Delta |
| --- | ---: | ---: | ---: |
| ACTIVE-aanbiedingen totaal | 19.146 | **19.192** | **+46** |
| — Amazon | 3.600 | 3.600 | 0 |
| — eBay | 15.546 | **15.592** | **+46** |
| Unieke koopbare onderdelen | 8.455 | **8.459** | **+4** |
| — NL | 7.735 | **7.737** | **+2** |
| — DE | 4.766 | **4.802** | **+36** |
| — beide markten | 4.046 | **4.080** | **+34** |
| — NL-only | 3.689 | 3.657 | −32 |
| — DE-only | 720 | 722 | +2 |

Scope van 168 onderhoudsonderdelen: NL 122 → **124**, DE 77 → **113**, beide 72 → **106**, unie 127 → **131**, zero-buy 41 → **37**. De daling van NL-only met 32 komt doordat 33 bestaande NL-only onderdelen DE-dekking kregen en 1 nieuw onderdeel (`42267106058`) NL-only toevoegde.

**Add-only en behoud:**
- 0 verloren koopbare onderdelen (8.455/8.455 aanwezig), 0 verloren leveringsmarkten, 0 verloren marketplaces; `base80_preserved: true`.
- Basis 80 onderhoudsonderdelen ongewijzigd: NL 73 / DE 74 / beide 72 / unie 75 / zero-buy 5 (`00004007026`, `00004007028`, `00004007030`, `36100020039`, `48127106062`); `30030006817` blijft NL-only; `00004007027` en `00004007029` blijven DE-only.
- H5-onderhoudssecties ongewijzigd gerenderd: NL 130 modellen met sectie / 111 met koopknop / **648 knoppen** / 64 unieke directe onderdelen (hosts `amazon.nl`, `ebay.nl`); DE 130 / 112 / **534 knoppen** / 74 unieke directe onderdelen (hosts `amazon.de`, `ebay.de`); unie 74; 74 bewezen onderhoudsonderdelen met gerenderde knop.
- Archief: 13.125 ACTIVE rijen (H6 + Wave 10P add-only; 0 bestaande rijen gewijzigd/verwijderd). Evidence-registry: 3.616 records (94 H6 + 14 Wave 10P toegevoegd; 0 verwijderd).
- Productieteller versus archief: archief kreeg +50 H6-ACTIVE-rijen; productie telt netto +46 ACTIVE. Alle 50 nieuwe aanbiedingen zijn individueel op productiepagina's aangetoond. Het verschil van 4 komt doordat de bestaande add-only persistent-store-reconciliatie (`EbayStoreBootstrap`) bestaande ACTIVE-runtime-rijen met nieuwe marktdekking bijwerkt in plaats van als nieuwe rij toe te voegen; de gemeten dekking (+4 unieke, +2 NL, +36 DE) is volledig aanwezig.

**Kooproutes op productie:**
- **Deelpagina's:** 58/58 routecontroles geslaagd (48 DE-routes + 10 NL-routes), 0 fouten. Alle **50/50** nieuwe aanbiedingen zijn zichtbaar als directe eBay-link met het juiste item-ID en `campid=5339245312` op de NL- of DE-onderdeelpagina; alle 37 onderdelen zijn koopbaar met de verwachte markt en marketplace.
- **Modelpagina's:** 112 fitment-modelcontroles; 73 geslaagd, 39 niet vermeld op de bestaande modelpagina-partslist, 0 fouten. **7 nieuwe eerste kooplinks** (5 NL: HS 72, HS 74, HS 76, HS 85 voor `42267106058` en MS 462 voor `11421410900`; 2 DE: HL 75 voor `42307106051` en MS 462 voor `11421410900`) en **66 nieuwe DE-kooplinks** op bestaande NL-only modellen. De 39 niet-vermelde combinaties zijn 37 bestaande DE-modelpagina's waarop het onderdeel niet in de bestaande documentatiegestuurde partslist staat plus 2 eerste-DE-checks voor `42377106055` (HS 86, HS 87); de DE-onderdeelpagina `/de/ersatzteil/42377106055/` en de kooproute werken wel. Aan de modelpagina-onderdelenlijsten is niets veranderd. De 4 fitmentverwijzingen zonder zelfstandige publieke modelpagina (HL KM, HL KM 0, HL KM 30, HSA 150 0) zijn niet in de 112 checks opgenomen.

## 7. API-verbruik, technische wijzigingen en reproduceerbaarheid

**API-verbruik:** 670 eBay Browse-calls (570 search + 100 get_item), quotum 2.690 → 2.020 (reserve 400; 0× HTTP 429). Dat is **13,4 calls per nieuw geïmporteerd archiefrecord** (670/50), **14,6 calls per netto nieuwe productie-ACTIVE-aanbieding** (670/46), **167,5 calls per nieuw uniek koopbaar onderdeel** (670/4) en **18,1 calls per onderdeel met nieuwe offers** (670/37). Automatisch aangevuld bewijs: 94 nieuwe H6-records en 6 hergebruik-updates in `ebay_evidence_registry.json` (na merge 3.616 records; 0 verwijderd), plus volledige identity-/matchbewijs voor alle 50 offers (49× `EXACT_MPN`, 1× `EXACT_PART_NUMBER_WITH_CORROBORATION`).

**Technische wijzigingen en reproduceerbaarheid:**

Gewijzigd/nieuw:
- `scripts/handleidingen6_maintenance_scale.mjs`: doelenselectie over 80 + 88 onderhoudsonderdelen, prioritering, resumable live eBay-verwerving, quota/reserve-bewaking en run store.
- `scripts/handleidingen6_import_ebay.mjs`: productie-first add-only import met receipt via bestaande `MeasuredOfferImporter`.
- `scripts/handleidingen6_production_measure.mjs`: reproduceerbare read-only voor-/nameting en HTML-verificatie van nieuwe kooproutes; in de docs-PR aangescherpt voor de werkelijke productie-anchors (offer-type, marktplaats-hosts) en voor het afzonderlijk rapporteren van fitments die niet in de bestaande modelpagina-partslist staan.
- `data/affiliate/ebay_offers.json`: +50 H6-ACTIVE-rijen add-only (na merge met Wave 10P: 13.125 ACTIVE; 0 bestaande rijen gewijzigd/verwijderd).
- `data/affiliate/ebay_evidence_registry.json`: +94 H6-bewijsrecords en 6 hergebruik-updates; na merge met Wave 10P: 3.616 records; 0 verwijderd.

Bewijs onder `output/handleidingen-6/`: `ebay/targets.json`, `ebay/live_checkpoints/*.json` (96), `ebay/run_store_search.json`, `ebay/ebay_import_receipt.json`, `ebay/ebay_acquisition.json`, `production_before.json`, `production_after.json` (na deploy).

Checks voor release:
- `npm run test:gate`: 7/7 groen.
- `node --check` op nieuwe/gewijzigde scripts: groen.
- `git diff --check`: schoon.
- Add-only bewijs: alle bestaande archiefrijen en bewijsrecords behouden; H6 voegde 50 ACTIVE-rijen toe (0 updates/conflicten/gate-afwijzingen in import); CI 10/10 groen op PR #545 vóór squash-merge.

Geen Codex-review en geen herarchitectuur. Bestaande Two-Gate, Amazon-matching, affiliate-tags, SEO, modelpagina's en machinepaspoorten zijn niet aangepast.
