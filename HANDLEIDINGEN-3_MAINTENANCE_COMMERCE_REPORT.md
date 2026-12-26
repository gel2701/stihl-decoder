# HANDLEIDINGEN-3 — Official Maintenance & Parts Commerce

Datum: 25 december 2026
Branch: `feat/handleidingen-3-maintenance-commerce`

## Samenvatting

Officiële STIHL-handleidingen zijn nu op 45 bestaande modelpagina's gekoppeld aan een compacte sectie **Onderhoud en passende onderdelen** (NL) / **Wartung und passende Teile** (DE). De sectie toont per onderhoudsitem de technische specificatie uit de handleiding, het exacte document met revisie en pagina, bewezen STIHL-onderdeelnummers met OEM-link en uitsluitend directe koopknoppen uit de bestaande ACTIVE-affiliateregistry voor het juiste land. Het machinepaspoort toont dezelfde informatie voor het bekende model en de bekende uitvoering, met expliciete onzekerheid als de uitvoering niet is vastgesteld. Er zijn **0 nieuwe aanbiedingen** geactiveerd en geen bestaande gegevens zijn aangepast om tellingen passend te maken.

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

Items naar soort: bougie 43, luchtfilter 39, zaagblad 15, zaagketting 3, maaikop 5, smeerpunt 4, snijmessen 2, brandstoffilter/aanzuigkop 1. Servicekits zijn uit deze individual items geweerd (die staan al in de bestaande servicekit-sectie). Elke item-koppeling bevat `document_id`, titel, taal, datum, revisie (`revision` of `revision_status: NOT_STATED_IN_PDF`), paginanummer en directe PDF-paginalink.

Prioritaire evaluatiemodellen:
- **MS 170**: bougie (2 bewezen pluggen, pag. 57; interval 100 u pag. 54), luchtfilter (pag. 53), zaagblad (pag. 53); 3 NL-koopknoppen.
- **MS 230**: bougie (pag. 49), luchtfilters (pag. 49), zaagketting (pag. 54), zaagbladen (pag. 54), intervallen pag. 42/50; 5 NL- en 4 DE-koopknoppen.
- **MS 261**: bougies (pag. 41), HD2/luchtfilters (pag. 39), interval bougie 100 u pag. 33; 4 NL- en 2 DE-koopknoppen.
- **FS 131**: luchtfilter (pag. 46), maaikoppen AutoCut C 26-2 en AutoCut 27-2 (pag. 19–20), bougiespecificatie (pag. 47), smeerinterval 25 u (pag. 43); 3 NL-koopknoppen.
- **HS 82 R**: bougies (uitvoeringsgebonden, pag. 20), messensets (uitvoeringsgebonden, pag. 25), smeerinterval 25 u (pag. 26), uitlaatinterval 20 u (pag. 22); 1 NL- en 2 DE-koopknoppen.
- **044**: niet gepubliceerd. De beschikbare legacy-PDF heeft geen tekstlaag; vastgelegd als `NEEDS_EVIDENCE` / `NO_TEXT_MAINTENANCE_SECTION`. Geen verzonnen gegevens.

Overige overgeslagen modellen: `017`, `021`, `023`, `025` (legacy zonder tekstlaag) en `br-600` (geen onderhoudssectie in de tekstlaag). Bij `fs-130` is een onterecht geextraheerde waarschuwingstekst ("authorized by STIHL. Always press") niet als bougiespecificatie gepubliceerd; dat model toont alleen de aantoonbare intervallen. `bg-56` is opgeschoond van "van STIHL" in de bougiespecificatie.

## 2. Nieuw bewezen onderdeel-modelrelaties

- **166** bewezen model-onderdeelrelaties over 43 modellen en 51 unieke canonieke STIHL-onderdelen.
- Opgebouwd uit bestaande officiële fitments (`data/model_part_fitments.json`), geldige supersessions binnen de bestaande scope (`scope.model_ids`/`variant_keys`) en de officiële handleidingspecificatie. Een bougietype is nooit gebruikt als bewijs voor een commerciële ASIN.
- Classificatie: `EXPLICIT_PART_AND_MODEL` (102 items), `SPEC_ONLY` (10 items), `NEEDS_EVIDENCE` (82 kandidaten), `CONTRADICTION` (68 kandidaten). Alleen de eerste klasse krijgt onderdeelnummers en koopknoppen.
- Alle 51 onderdeelnummers bestaan in de bestaande catalogus van 18.480 onderdelen; fitments (181.394) zijn ongewijzigd.

## 3. Extra onderhoudsonderdelen zichtbaar op modelpagina's

- **47 unieke bewezen onderdelen** zijn zichtbaar op de modelpagina's (46 op NL-pagina's, 42 op DE-pagina's); 4 van de 51 bewezen onderdelen vallen buiten de compacte weergavecaps en blijven in de data/audit staan.
- **45 NL-secties** (waarvan 38 ook op DE-pagina's; 7 modellen zijn niet DE-gepubliceerd: FS 131, MS 251, MS 261 C-M, MS 362 C-M, MS 200 T, HT 133, HT 103).
- Elke sectie toont maximaal 5 items, maximaal 3 onderdelen per item en maximaal 4 intervallen; optionele onderdelen zonder koopknop worden alleen als bewezen OEM-link getoond.
- DE-pagina's gebruiken uitsluitend Duitse zichtbare labels, specificaties, koppen, knoppen en `id="wartung-und-passende-teile"`; NL-taal in de sectie is getest als afwezig.

## 4. Onderhoudsonderdelen met directe koopknop

- **36 unieke onderdelen** met een directe ACTIVE-aanbieding zijn zichtbaar met koopknop: 30 met een NL-aanbieding, 29 met een DE-aanbieding, 23 met beide.
- **NL**: 40 modellen met minimaal één koopknop, 125 directe koopknoppen in de secties.
- **DE**: 31 DE-gepubliceerde modellen met minimaal één koopknop, 61 directe koopknoppen.
- Alleen directe aanbiedingen die de bestaande marketvalidatie (`validateMarketAffiliateUrl`), marktpartitie en sortering passeren worden getoond; er is geen zoekfallback in de sectie. Knoppen hebben minimaal 44 px, `rel="sponsored nofollow noopener"`, de bestaande affiliate-tag per marktplaats en de bestaande trackingvelden. Landen krijgen alleen hun eigen marktplaatsen (NL: amazon.nl/ebay.nl; DE: amazon.de/ebay.de).

## 5. Extra unieke direct koopbare onderdelen

- **13 extra unieke onderdelen** krijgen op deze modelpagina's voor het eerst een directe koopknop die niet al elders op dezelfde pagina buiten de nieuwe sectie werd getoond: `36360000050`, `30050007405`, `40027102169`, `40028202302`, `40037102115`, `30050083403`, `30050083405`, `42287106050`, `30030005217`, `30030005221`, `30050003905`, `42377106053` (HS 82 R messenset) en `42377106054`.
- In totaal zijn 36 unieke bewezen onderdelen direct koopbaar in de secties; 23 daarvan hadden al een directe koopknop elders op dezelfde modelpagina.
- Geen nieuwe onderdelen aan de catalogus toegevoegd.

## 6. Nieuwe ACTIVE Amazon- en eBay-aanbiedingen

**0 nieuwe ACTIVE-aanbiedingen.** De bestaande `data/affiliate/verified_amazon_registry.json` en `data/affiliate/ebay_offers.json` zijn niet gewijzigd; alle 60 bereikbare aanbiedingen in de secties zijn bestaande ACTIVE-aanbiedingen. Two-Gate, tags, leveringsvoorwaarden en bewijsversheid zijn niet versoepeld. `npm run test:gate` (7/7) bevestigt de affiliate-consistentie.

## 7. NEEDS_EVIDENCE en conflicten

Recordniveau-reconciliatie in `data/official_manual_reconciliation.json` (script `scripts/handleidingen3_reconcile_manual_counts.mjs`, read-only):

- **104 oorspronkelijke conflicten**: 68 opgelost in HANDLEIDINGEN-2 + **36 resterende** (`in_phase1: true`).
- **68 open conflicten bij 51 modellen**: 36 uit fase 1 en 32 nieuwe conflicten bij 27 modellen (naast de eerdere 51). De nieuwe conflicten zijn hoofdzakelijk meetnorm-/revisieverschillen (18 power_kw, 7 weight_kg, 2 power_hp-gerelateerd via meetnorm, 2 spark_plug-opties, 1 spark_plug-bronverschil, 2 rounding/revisie, 2 meerdere officiële revisies); geen bestaande waarden zijn overschreven.
- **Resolved**: 80 records in `official_manual_enrichment.json` en `official_manual_extraction_report.json` (44 `RESOLVED_APPROVED_OPTIONS`, 16 `RESOLVED_V2_CORROBORATED`, 6 `RESOLVED_CORRECTED`, 13 `RESOLVED_V2_EXTRACTION_CORRECTION`, 1 `RESOLVED_EXTRACTION_ERROR`). `output/handleidingen-2/conflict_summary.json` noemt 81; het verschil is op recordniveau verklaard: die snapshot telt 9 corrected-records (waarvan 4 displacement_cc) tegen 6 in de laatste report/enrichment (waarvan 1 displacement_cc); twee snapshot-corrected-records zijn in de enrichment `RESOLVED_V2_CORROBORATED` en één snapshot-record heeft geen resolved record in de enrichment. De 80 enrichment-records zijn leidend; er is niets aangepast om dit gelijk te trekken.
- **259 canonieke machines vs 249 bestaande modelpagina's**: 259 machine-rijen in de officiële registratie zijn gekoppeld aan een canonieke modelpagina; die verwijzen naar 249 unieke bestaande pagina's. Tien pagina's hebben twee machine-namen (FS 131/131.0, FS 240/240.0, FS 261/261.0, FS 91/91.0, MS 162/162.0, MS 172/172.0, MS 182/182.0, MSA 160 C-B/160.0 C-B, MSA 200 C-B/200.0 C-B, MSA 220 C-B/220.0 C-B). 503 machine-rijen staan alleen in het documentatieregister zonder modelpagina.
- **Variantgebonden vs modelbreed**: 1.156 modelbrede specificatierecords op pagina's (1.150 velden + 6 correcties). Variantgebonden waarnemingen worden niet naar de modelpagina gepromoveerd wanneer varianten verschillende waarden hebben: `hl-145:weight_kg` is weerhouden (1,4 kg HL 0°/500 mm; 1,8 kg HL 145°/500 mm; 1,9 kg HL 145°/600 mm). In de nieuwe onderhoudsdata zijn 11 items en 17 part-refs expliciet `VARIANT` (bijv. HS 82 R, MS 261 C-M) tegen 101 items en 149 part-refs `MODEL_WIDE`; het paspoort verbergt variantgebonden items bij een onbekende of niet-bevestigde uitvoering.
- **Onderhoudsaudit**: 82 `NEEDS_EVIDENCE`-kandidaten (69 generieke zuigkop/onopgeloste sectie, 13 bougietype niet in onderdeelnaam) en 68 tegenstrijdige kandidaten (29 bougietype niet in de handleidingslijst, 14 zaagbladbreedte, 11 zaagbladsteek, 6 maaikop niet in goedgekeurde combinaties, 4 zaagkettingbreedte, 3 zaagbladlengte, 1 kettingsteek). Deze kandidaten zijn nooit gepubliceerd als bewezen koppeling.

## 8. Verbeteringen aan machinepaspoorten

- **Gedeeld paspoort** (`PublicPassportTemplate.js`): nieuwe compacte sectie met dezelfde bewezen data, handles, paginalinks en directe marktkoppen; de bestaande modelhandleiding-scope-notitie blijft staan en de sectie voegt toe: "Een modelhandleiding bevestigt geen individueel bouwjaar, serienummer of eigendom."
- **Machinegarage** (`IntentPageTemplate.js`): het detailpaneel van een opgeslagen machine haalt via de bestaande `GET /api/passport/model-intelligence` nu ook `maintenance` op en rendert de sectie in de taal van het paspoort. De API geeft een volledig gelokaliseerde payload met live marktaanbiedingen per land.
- **Model + uitvoering**: bekende uitvoering wordt gebruikt voor variantgebonden items (HS 82 R `R` toont bougie en messenset). Bij onbekende uitvoering of `variant_unconfirmed` worden alleen modelbrede items getoond met een duidelijke waarschuwing; bij bevestigde uitvoering met variantdata staat expliciet dat de variant is meegenomen.
- Onzekere gegevens blijven gemarkeerd; de handleiding wordt nooit gepresenteerd als bewijs voor bouwjaar, serienummer of eigendom.
- Getest in de NL- en DE-paspoortweergave en via de API-payload (`buildMaintenancePassportData`).

## 9. Productieverificatie

Read-only verificatiescript: `scripts/handleidingen3_production_verify.mjs` (opent geen affiliatelinks, wijzigt geen data, gebruikt `EXPECTED_COMMIT`). Pre-release affiliate-baseline vastgelegd op productiecommit `062550401ca8f668db15c123323b10064d958263`: 19.023 ACTIVE-aanbiedingen, 8.436 unieke koopbare onderdelen.

Productiecontrole na merge/deploy: nog niet uitgevoerd op het moment van schrijven; resultaten worden hieronder bijgewerkt na de Render-deploy.

## 10. Behoud van bestaande Nederlandse en Duitse affiliateaanbiedingen

- Geen wijzigingen aan `data/affiliate/**`, `src/affiliate/**`, Two-Gate, tags, koopknopvolgorde, ACTIVE-status, SEO-canonicals of serienummerdata.
- `npm run test:gate` 7/7 groen; bestaande officiële-handleidingentests 18/18 groen; nieuwe gerichte suite `tests/handleidingen3_maintenance_commerce.test.js` 7/7 groen.
- `git diff` raakt alleen `server.js`, `src/components/IntentPageTemplate.js`, `src/components/ModelPageTemplate.js`, `src/components/PublicPassportTemplate.js`, `src/components/de/GermanPages.js`, nieuwe bestanden en tests/docs.
- Productiecontrole vergelijkt na deploy de ACTIVE-aanbiedingen en unieke koopbare onderdelen met de baseline en controleert bestaande canonicals, handleidingsblokken en affiliateknoppen buiten de nieuwe sectie.

## Bestanden en reproduceerbaarheid

- Extractie: `scripts/handleidingen3_extract_maintenance.mjs` → `data/official_maintenance_extraction.json`.
- Koppeling: `scripts/handleidingen3_build_maintenance_commerce.mjs` → `data/maintenance_commerce.json`, `src/data/maintenanceCommerce.js`.
- Reconciliatie: `scripts/handleidingen3_reconcile_manual_counts.mjs` → `data/official_manual_reconciliation.json`.
- UI/paspoort: `src/components/MaintenanceParts.js`, integratie in `ModelPageTemplate.js`, `de/GermanPages.js`, `PublicPassportTemplate.js`, `IntentPageTemplate.js`, API in `server.js`.
- Verificatie: `scripts/handleidingen3_production_verify.mjs`, `tests/handleidingen3_maintenance_commerce.test.js`.
