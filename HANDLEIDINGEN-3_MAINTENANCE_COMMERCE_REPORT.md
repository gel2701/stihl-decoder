# HANDLEIDINGEN-3 — Official Maintenance & Parts Commerce

Datum: 26 december 2026
Release: PR #524 (functie), #525 (compacte primaire koopknoppen), #526 (uitvoering in paspoort/API), #527 (44px paspoortknoppen)
Productie: commit `c86a46613f627cdbd5604bd0bfc1529350398c43`, deployed `2026-12-26T00:57:17.966Z`

## Samenvatting

Officiële STIHL-handleidingen zijn op 45 bestaande modelpagina's gekoppeld aan een compacte sectie **Onderhoud en passende onderdelen** (NL) / **Wartung und passende Teile** (DE). De sectie toont per onderhoudsitem de technische specificatie uit de handleiding, het exacte document met revisie en pagina, bewezen STIHL-onderdeelnummers met OEM-link en uitsluitend directe koopknoppen uit de bestaande ACTIVE-affiliateregistry voor het juiste land. Het machinepaspoort toont dezelfde informatie voor het bekende model en de bekende uitvoering, met expliciete onzekerheid als de uitvoering niet is vastgesteld. Er zijn **0 nieuwe aanbiedingen** geactiveerd en geen bestaande gegevens zijn aangepast om tellingen passend te maken.

Productieverificatie na deploy: **533/533 checks geslaagd, 0 mislukt**, 28 NL- en 28 DE-modellen, mobiele Playwright-controles voor NL/DE-modelpagina's en beide paspoorten groen. Affiliatebaseline vóór en na de release ongewijzigd op **19.023 ACTIVE-aanbiedingen / 8.436 unieke koopbare onderdelen**.

## 1. Geëxtraheerde onderhoudsgegevens

Bron: `data/official_maintenance_extraction.json` (51 doelmodellen, 38 unieke officiële documenten, 309 maintenance-tasks, 82 intervallen, 62 goedgekeurde maaikoppen, 49 snijmessen). Gebruikt zijn de bestaande officiële registratie en documenten; alleen tekstpagina's in de taal van het gekozen document zijn gebruikt, inhoudsopgaven zijn overgeslagen.

| Onderwerp | Aantal |
| --- | --- |
| Modellen met gepubliceerde sectie | 45 (44 met items, 1 met alleen intervallen) |
| Modellen met bewezen onderdeelkoppeling | 43 |
| Onderhoudsitems totaal | 112 |
| Items met bewezen onderdeel | 102 |
| Items alleen specificatie (`SPEC_ONLY`) | 10 |
| Bewezen model-onderdeelrelaties | 166 |
| Unieke bewezen onderdelen | 51 |
| Onderhoudsintervallen met expliciete uren | 82 |
| NL-secties in productie | 45 |
| DE-secties in productie | 45 |

Items naar soort: bougie 43, luchtfilter 39, zaagblad 15, zaagketting 3, maaikop 5, smeerpunt 4, snijmessen 2, brandstoffilter/aanzuigkop 1. Servicekits zijn uit deze individual items geweerd (die staan al in de bestaande servicekit-sectie). Elke item-koppeling bevat `document_id`, titel, taal, datum, revisie (`revision` of `revision_status: NOT_STATED_IN_PDF`), paginanummer en directe PDF-paginalink.

Prioritaire evaluatiemodellen (productie, 26-12-2026):
- **MS 170**: 3 items, 4 bewezen onderdelen zichtbaar (bougie pag. 57, luchtfilter pag. 53, zaagblad pag. 53; interval 100 u pag. 54); NL 4 directe onderdelen / 8 knoppen, DE 3 / 4.
- **MS 230**: 4 items, 6 onderdelen zichtbaar (bougie pag. 49, luchtfilters pag. 49, zaagketting pag. 54, zaagbladen pag. 54, intervallen pag. 42/50); NL 5 / 9, DE 4 / 7.
- **MS 261**: 2 items, 5 onderdelen zichtbaar (bougies pag. 41, HD2/luchtfilters pag. 39, interval bougie 100 u pag. 33); NL 5 / 9, DE 4 / 7.
- **FS 131**: 4 items, 3 onderdelen zichtbaar (luchtfilter pag. 46, maaikoppen AutoCut C 26-2 en AutoCut 27-2 pag. 19–20, bougiespecificatie pag. 47, smeerinterval 25 u pag. 43); NL 3 / 5, DE 3 / 3.
- **HS 82 R**: 3 items, 4 onderdelen zichtbaar (bougies uitvoeringsgebonden pag. 20, messensets uitvoeringsgebonden pag. 25, smeerinterval 25 u pag. 26, uitlaatinterval 20 u pag. 22); NL 1 / 2, DE 3 / 3.
- **044**: niet gepubliceerd. De beschikbare legacy-PDF heeft geen tekstlaag; vastgelegd als `NEEDS_EVIDENCE` / `NO_TEXT_MAINTENANCE_SECTION`. Geen verzonnen gegevens.

Overige overgeslagen modellen: `017`, `021`, `023`, `025` (legacy zonder tekstlaag) en `br-600` (geen onderhoudssectie in de tekstlaag). Bij `fs-130` is een onterecht geextraheerde waarschuwingstekst ("authorized by STIHL. Always press") niet als bougiespecificatie gepubliceerd; dat model toont alleen de aantoonbare intervallen. `bg-56` is opgeschoond van "van STIHL" in de bougiespecificatie.

## 2. Nieuw bewezen onderdeel-modelrelaties

- **166** bewezen model-onderdeelrelaties over 43 modellen en 51 unieke canonieke STIHL-onderdelen.
- Opgebouwd uit bestaande officiële fitments (`data/model_part_fitments.json`), geldige supersessions binnen de bestaande scope (`scope.model_ids`/`variant_keys`) en de officiële handleidingspecificatie. Een bougietype is nooit gebruikt als bewijs voor een commerciële ASIN.
- Classificatie: `EXPLICIT_PART_AND_MODEL` (102 items), `SPEC_ONLY` (10 items), `NEEDS_EVIDENCE` (82 kandidaten), `CONTRADICTION` (68 kandidaten). Alleen de eerste klasse krijgt onderdeelnummers en koopknoppen.
- Alle 51 onderdeelnummers bestaan in de bestaande catalogus van 18.480 onderdelen; fitments (181.394) zijn ongewijzigd.

## 3. Extra onderhoudsonderdelen zichtbaar op modelpagina's

- Productie toont **49 unieke bewezen onderdelen op NL-pagina's** en **50 op DE-pagina's** (data bevat 51 unieke bewezen onderdelen; de compacte caps kunnen een enkel onderdeel op een specifieke pagina weglaten).
- **45 NL-secties** en **45 DE-secties**; alle 45 modellen met onderhoudsdata hebben een Duitstalige pagina. `fs-130` toont alleen intervallen (geen onderdelen).
- Elke sectie toont maximaal 5 items, maximaal 3 onderdelen per item en maximaal 4 intervallen; optionele onderdelen zonder koopknop worden alleen als bewezen OEM-link getoond.
- DE-pagina's gebruiken uitsluitend Duitse zichtbare labels, specificaties, koppen, knoppen en `id="wartung-und-passende-teile"`; NL-taal in de sectie is in de productiecontrole getest als afwezig.
- De sectie toont per onderdeel alleen primaire directe aanbiedingen per provider/brand/verpakkingsslot, zodat de sectie compact blijft; extra alternatieve listings blijven bereikbaar via de bestaande marktplaats-secties elders op de pagina.

## 4. Onderhoudsonderdelen met directe koopknop

Productiecijfers over alle 45 modellen (read-only nameting na deploy):
- **NL**: 43 modellen met minimaal één koopknop, **267 directe koopknoppen** in de secties, 41 unieke onderdelen met directe aanbieding.
- **DE**: 43 modellen met minimaal één koopknop, **179 directe koopknoppen**, 42 unieke onderdelen met directe aanbieding.
- Op de 28 NL+DE verificatiemodellen samen: 192 NL-knoppen en 126 DE-knoppen; 44 zichtbare bewijsonderdelen en 39 unieke onderdelen met directe koopknop.
- De conservatieve checked-in offer-snapshot noemt 36 unieke onderdelen met aanbieding (30 NL, 29 DE, 23 beide); de productieomgeving heeft meer live ACTIVE-aanbiedingen in de bestaande registry. De productiecontrole toetst daarom dynamisch dat elk getoond onderdeel een bewezen onderdeel van het model is en dat elke knop een geldige directe aanbieding voor de markt is.
- Alleen directe aanbiedingen die de bestaande marketvalidatie (`validateMarketAffiliateUrl`), marktpartitie en sortering passeren worden getoond; er is geen zoekfallback in de sectie. Knoppen hebben minimaal 44 px, een sponsored-relatie, de bestaande affiliate-tag per marktplaats en de bestaande trackingvelden. Landen krijgen alleen hun eigen marktplaatsen (NL: amazon.nl/ebay.nl; DE: amazon.de/ebay.de).

## 5. Extra unieke direct koopbare onderdelen

- Productie: **26 unieke onderdelen** krijgen op ten minste één taalversie een directe koopknop in de nieuwe sectie terwijl die niet al elders op dezelfde pagina buiten de sectie werd getoond: **16 uniek op NL-pagina's** en **23 uniek op DE-pagina's**.
- Unie (26): `00003503504`, `11281201602`, `11281201603`, `11291201603`, `11301240800`, `11351201601`, `11391201602`, `11401404401`, `11401404402`, `11411201602`, `11411404400`, `30030005217`, `30030005221`, `30030009731`, `30050003905`, `30050004805`, `30050007405`, `30050083403`, `30050083405`, `36360000050`, `40027102169`, `40028202302`, `40037102115`, `42287106050`, `42377106053`, `42377106054`.
- Geen nieuwe onderdelen aan de catalogus toegevoegd.

## 6. Nieuwe ACTIVE Amazon- en eBay-aanbiedingen

**0 nieuwe ACTIVE-aanbiedingen.** De bestaande `data/affiliate/verified_amazon_registry.json` en `data/affiliate/ebay_offers.json` zijn niet gewijzigd; alle getoonde directe knoppen komen uit bestaande ACTIVE-aanbiedingen en de bestaande marketvalidatie. Two-Gate, tags, leveringsvoorwaarden en bewijsversheid zijn niet versoepeld. `npm run test:gate` (7/7) bevestigt de affiliate-consistentie. De productie-baseline (19.023 ACTIVE / 8.436 unieke koopbare onderdelen) is na deploy exact gelijk gebleven.

## 7. NEEDS_EVIDENCE en conflicten

Recordniveau-reconciliatie in `data/official_manual_reconciliation.json` (script `scripts/handleidingen3_reconcile_manual_counts.mjs`, read-only):

- **104 oorspronkelijke conflicten**: 68 opgelost in HANDLEIDINGEN-2 + **36 resterende** (`in_phase1: true`).
- **68 open conflicten bij 51 modellen**: 36 uit fase 1 en 32 nieuwe conflicten bij 27 modellen (naast de eerdere 51). De nieuwe conflicten zijn hoofdzakelijk meetnorm-/revisieverschillen (18 power_kw, 7 weight_kg, 2 power_hp-gerelateerd via meetnorm, 2 spark_plug-opties, 1 spark_plug-bronverschil, 2 rounding/revisie, 2 meerdere officiële revisies); geen bestaande waarden zijn overschreven.
- **Resolved**: 80 records in `official_manual_enrichment.json` en `official_manual_extraction_report.json` (44 `RESOLVED_APPROVED_OPTIONS`, 16 `RESOLVED_V2_CORROBORATED`, 6 `RESOLVED_CORRECTED`, 13 `RESOLVED_V2_EXTRACTION_CORRECTION`, 1 `RESOLVED_EXTRACTION_ERROR`). `output/handleidingen-2/conflict_summary.json` noemt 81; het verschil is op recordniveau verklaard: die snapshot telt 9 corrected-records (waarvan 4 displacement_cc) tegen 6 in de laatste report/enrichment (waarvan 1 displacement_cc); twee snapshot-corrected-records zijn in de enrichment `RESOLVED_V2_CORROBORATED` en één snapshot-record heeft geen resolved record in de enrichment. De 80 enrichment-records zijn leidend; er is niets aangepast om dit gelijk te trekken.
- **259 canonieke machines vs 249 bestaande modelpagina's**: 259 machine-rijen in de officiële registratie zijn gekoppeld aan een canonieke modelpagina; die verwijzen naar 249 unieke bestaande pagina's. Tien pagina's hebben twee machine-namen (FS 131/131.0, FS 240/240.0, FS 261/261.0, FS 91/91.0, MS 162/162.0, MS 172/172.0, MS 182/182.0, MSA 160 C-B/160.0 C-B, MSA 200 C-B/200.0 C-B, MSA 220 C-B/220.0 C-B). 503 machine-rijen staan alleen in het documentatieregister zonder modelpagina.
- **Variantgebonden vs modelbreed**: 1.156 modelbrede specificatierecords op pagina's (1.150 velden + 6 correcties). Variantgebonden waarnemingen worden niet naar de modelpagina gepromoveerd wanneer varianten verschillende waarden hebben: `hl-145:weight_kg` is weerhouden (1,4 kg HL 0°/500 mm; 1,8 kg HL 145°/500 mm; 1,9 kg HL 145°/600 mm). In de nieuwe onderhoudsdata zijn 11 items en 17 part-refs expliciet `VARIANT` (bijv. HS 82 R, MS 261 C-M) tegen 101 items en 149 part-refs `MODEL_WIDE`; het paspoort verbergt variantgebonden items bij een onbekende of niet-bevestigde uitvoering.
- **Onderhoudsaudit**: 82 `NEEDS_EVIDENCE`-kandidaten (69 generieke zuigkop/onopgeloste sectie, 13 bougietype niet in onderdeelnaam) en 68 tegenstrijdige kandidaten (29 bougietype niet in de handleidingslijst, 14 zaagbladbreedte, 11 zaagbladsteek, 6 maaikop niet in goedgekeurde combinaties, 4 zaagkettingbreedte, 3 zaagbladlengte, 1 kettingsteek). Deze kandidaten zijn nooit gepubliceerd als bewezen koppeling.

## 8. Verbeteringen aan machinepaspoorten

- **Gedeeld paspoort** (`PublicPassportTemplate.js`): compacte sectie met dezelfde bewezen data, handles, paginalinks en directe marktkoppen; de bestaande modelhandleiding-scope-notitie blijft staan en de sectie voegt toe: "Een modelhandleiding bevestigt geen individueel bouwjaar, serienummer of eigendom."
- **Machinegarage** (`IntentPageTemplate.js`): het detailpaneel van een opgeslagen machine haalt via `GET /api/passport/model-intelligence` nu ook `maintenance` op en rendert de sectie in de taal van het paspoort. De API geeft een volledig gelokaliseerde payload met live marktaanbiedingen per land.
- **Model + uitvoering**: de bekende uitvoering en bevestigingsstatus worden vanuit het dossier meegegeven aan de API (`variant`, `variant_unconfirmed`). Bevestigde uitvoering toont variantgebonden items (HS 82 R `R`: bougie en messenset; MS 261 C-M `C-M`: bougie, luchtfilter, brandstoffilter); bij onbekende uitvoering of `variant_unconfirmed` worden alleen modelbrede items getoond met een duidelijke waarschuwing. De API-payload bevat daarnaast `has_variant_scoped_data` zodat het paspoort de onzekerheid ook toont als er geen modelbrede items zijn.
- **Onzekerheid en scope**: onzekere gegevens blijven gemarkeerd; de handleiding wordt nooit gepresenteerd als bewijs voor bouwjaar, serienummer of eigendom. De paspoortknoppen in de onderhoudssectie hebben minimaal 44 px hoogte.
- API-productiecontroles: `hs-82-r` zonder variant → alleen modelbrede items + `variantUnknown`; met `variant=R` → `spark_plug` en `cutting_blade` als `VARIANT` plus `lubrication` als `MODEL_WIDE`; met `variant_unconfirmed=1` → alleen modelbrede items. `044` geeft `available:false`.
- Mobiel getest in de NL- en DE-paspoortweergave: NL 390 px (MS 261 C-M, variant C-M) 3 items / 6 onderdelen / 10 knoppen, 44 px, geen overflow, onzekerheidsbox en scope-notitie aanwezig; DE 390 px (MS 230) 4 items / 6 onderdelen / 7 knoppen, 44 px, geen overflow, 0 Nederlandse woorden in de sectie.

## 9. Productieverificatie

Read-only verificatiescript: `scripts/handleidingen3_production_verify.mjs` (opent geen affiliatelinks, wijzigt geen data, gebruikt `EXPECTED_COMMIT`). Pre-release affiliate-baseline vastgelegd op productiecommit `062550401ca8f668db15c123323b10064d958263`: 19.023 ACTIVE-aanbiedingen, 8.436 unieke koopbare onderdelen.

Uitgevoerd na deploy van `c86a46613f627cdbd5604bd0bfc1529350398c43` (deployed `2026-12-26T00:57:17.966Z`, verificatie vastgelegd `2026-12-26T00:57:36Z`):
- **533/533 checks geslaagd, 0 mislukt**; `browser_checks_skipped` leeg.
- **28 NL- en 28 DE-modellen** volledig gecontroleerd op HTTP 200, sectie, titel, taal, item-/onderdeelidentiteit, bewijs van document en pagina, officiële PDF-links met paginanummer, compacte caps, OEM-links, directe knoppen (markt, tag, 44 px, geen zoekfallback) en behoud van bestaande canonical, handleidingsblok en affiliateknoppen buiten de sectie. Daarnaast FS 131 NL en 044 (geen kunstmatige sectie).
- **Playwright mobiel**: 7 modelpagina's (NL MS 170 390 px, MS 230 360 px, MS 261 390 px, FS 131 390 px; DE MS 170 390 px, MS 230 390 px, HS 82 R 360 px) allemaal geslaagd met 44 px knoppen, geen horizontale overflow, 0 externe affiliateverzoeken en aanwezige officiële handleidingen; beide paspoortdetails (NL/DE) geslaagd.
- **APIs/hubs/SEO**: paspoort-API NL/DE, variant-API-controles, paspoorthubs en bestaande NL-modelpagina-canonical/title geslaagd.
- **Affiliate**: vóór en na deploy exact **19.023 ACTIVE / 8.436 unieke koopbare onderdelen**; geen nieuwe of verwijderde aanbiedingen door deze release.
- **Platformbrede nameting** over alle 45 modellen NL+DE: 45/45 secties per taal, 43/43 modellen met directe knoppen, 267 NL- en 179 DE-knoppen, 49/50 zichtbare unieke onderdelen, 41/42 unieke directe onderdelen, 16/23 extra unieke directe onderdelen (26 uniek over beide talen).
- Opmerking testomgeving: de sandbox had geen systeembibliotheken voor Chromium; Playwright is gedraaid met lokaal uitgepakte Chromium-afhankelijkheden en lokale DejaVu/Symbola/Noto-fonts. Dit betreft alleen de testomgeving, niet de productiecode; er zijn geen affiliatelinks aangeklikt of externe affiliateverzoeken gedaan.

## 10. Behoud van bestaande Nederlandse en Duitse affiliateaanbiedingen

- Geen wijzigingen aan `data/affiliate/**`, `src/affiliate/**`, Two-Gate, tags, koopknopvolgorde, ACTIVE-status, SEO-canonicals of serienummerdata.
- `npm run test:gate` 7/7 groen; bestaande officiële-handleidingentests 18/18 groen; nieuwe gerichte suite `tests/handleidingen3_maintenance_commerce.test.js` 7/7 groen (samen 25/25). CI op alle vier de PR's (10/10 checks per ronde) groen; na de laatste merge met `main` (inclusief het gelijktijdig gelande SERIAL-3) opnieuw 10/10 groen.
- `git diff` van de feature raakt alleen de onderhoudsmodule/data, de integratie in bestaande templates/API, scripts/tests en docs; geen wijzigingen aan de catalogus, fitments, affiliate-registry of bestaande modelpagina-inhoud buiten de nieuwe sectie.
- Productiecontrole bevestigt behoud van bestaande canonicals, handleidingsblokken en affiliateknoppen buiten de nieuwe sectie op alle 28 NL- en 28 DE-verificatiemodellen, en exact gelijke ACTIVE/koopbare aantallen ten opzichte van de baseline.

## Bestanden en reproduceerbaarheid

- Extractie: `scripts/handleidingen3_extract_maintenance.mjs` → `data/official_maintenance_extraction.json`.
- Koppeling: `scripts/handleidingen3_build_maintenance_commerce.mjs` → `data/maintenance_commerce.json`, `src/data/maintenanceCommerce.js`.
- Reconciliatie: `scripts/handleidingen3_reconcile_manual_counts.mjs` → `data/official_manual_reconciliation.json`.
- UI/paspoort: `src/components/MaintenanceParts.js`, integratie in `ModelPageTemplate.js`, `de/GermanPages.js`, `PublicPassportTemplate.js`, `IntentPageTemplate.js`, API in `server.js`.
- Verificatie: `scripts/handleidingen3_production_verify.mjs`, `tests/handleidingen3_maintenance_commerce.test.js`; productie-uitkomst lokaal vastgelegd in `output/handleidingen-3/production_validation.json` en `output/handleidingen-3/production_metrics.json` (niet gecommit).
