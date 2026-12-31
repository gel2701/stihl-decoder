# UX-1B — Productierelease, Visual Parts Experience & Commercial Conversion

**Datum:** 2026-12-31 (UTC)
**Branch:** `freebuff/ux1b-visual-parts`
**Status:** afgerond — UX-1 (PR #592) en UX-1B (PR #599) gemerged, gedeployed en op productie gevalideerd. Productiecommit UX-1B: `366bb3f4a353fe026767a6dfad7eae362d328aa6`.

## 0. Samenvatting

- **PR #592 (UX-1)** is na groene CI (10/10) gesquasht gemerged als `d4f36cef9f3612f59ef1b09c7fc5609c8c28b0db` en is live op productie sinds **2026-12-31T21:37:34.565Z**. De productievalidatie met een echte browser (cloud Chromium) is groen: **18/18 desktopchecks en 6/6 mobiele checks**, 0 paginafouten en 0 externe affiliateverzoeken. De bestaande koopbare voorraad is ongewijzigd: **9.135 unieke koopbare onderdelen / 25.037 ACTIVE-aanbiedingen**.
- **PR #599 (UX-1B)** is na groene CI (**10/10**, inclusief trust-audit en browser-e2e) gesquasht gemerged als `366bb3f4a353fe026767a6dfad7eae362d328aa6`. De commit is voor het eerst live waargenomen op **2026-12-31T22:26:27.107Z** (`/api/version`: production, database connected/persistent, schema 4). De UX-1B-productievalidatie met de cloudbrowser is groen: **12/12 controles**, 0 paginafouten, 0 geopen affiliate-links; buyable vóór/na ongewijzigd **9.135 uniek / 25.062 ACTIVE** (inclusief de parallelle 25 Bol.com-aanbiedingen uit PR #597/#598).
- **UX-1B** levert een werkende, juridisch schone visuele onderdeelvinder: 9 eigen, generieke onderdeeltype-pictogrammen met klikbare hotspots, directe kaart met **benaming, OEM-nummer, compatibiliteit, vervangingsnummer en beschikbare koopmogelijkheden**. De koopknoppen worden uit de bestaande server-rijen gekloond; matching, Two-Gate, affiliate-tags en ACTIVE-aanbiedingen blijven ongewijzigd. Drive-contextfilter voorkomt benzine-labels op batterijmodellen, ketting/zaagblad-labels op trimmers en maaiblad-labels op kettingzagen.
- **MS 192** krijgt een expliciete variantkeuze (`?variant=c_e` / `?variant=t` in NL, `?variante=...` in DE); de basisweergave toont geen verzonnen posities, de variantweergave toont viewer + onderdeelvinder.
- **Diagramdata zijn verklaard** met een reproduceerbare audit: 18.480 unieke OEM-nummers; 16.934 daarvan hebben een betekenisvolle positie; 42.569 was de som van unieke onderdelen per model (model-onderdeelcombinaties, geen wereldwijd uniek aantal); 43.431 is het aantal positiekoppelingen per model/sectie in de basisweergave. **91.959 getekende posities in 534 weergaven zijn gecontroleerd: 0 afwijkingen.**
- **Officiële/derde-partij tekeningen:** geen publicatierecht of geautoriseerde feed gevonden (0 publiceerbare GHS/STIHL-tekeningen). De eigen pictogrammenpilot is voor alle 10 prioriteitsmodellen geleverd en is duidelijk gelabeld als eigen werk, niet als officiële STIHL-tekening.
- **Clarity/ conversie:** het deploymentmoment is vastgelegd. Er zijn nog geen 100 nieuwe sessies na de deploy beschikbaar (productie-Clarity-sync staat nog op 00:16:38Z; de connected-app-export telt 7 sessies in een rollend 24-uursvenster dat niet op het deploytijdstip te splitsen is). De bredere vergelijking staat daarom eerlijk op `INSUFFICIENT_POST_DEPLOY_SESSIONS`; er zijn geen post-deploy resultaten verzonnen.

## 1. Release PR #592

| Item | Bewijs |
|---|---|
| PR | #592 — UX-1 Commercial Conversion, Interactive Parts Diagrams & Customer Experience |
| Conflictcheck parallelle main | Alleen data-/testwijzigingen in main; geen conflicten met UX-1-bestanden |
| CI | 10/10 groen op head `0d1ad2c2` (quality-gate, 6 shards, node-contract-tests, trust-audit, browser-e2e) |
| Merge | Squash `d4f36cef9f3612f59ef1b09c7fc5609c8c28b0db` |
| Productie | `/api/version`: commit `d4f36cef`, environment `production`, database connected/persistent, schema 4; `deployed_at` 2026-12-31T21:37:34.565Z; hercontrole 21:40:10Z |
| Codex Review | Niet aangevraagd (conform opdracht) |

Na de UX-1-deploy is main verdergegaan met PR #597/#598 (Bol.com affiliate discovery, Two-Gate, batch 1 + seed-fix). De UX-1B-branch is vóór de release-PR schoon met `origin/main` (`fce9b741`) samengevoegd zonder conflicten; de Bol.com-tests (4/4) en de affiliate-quality-gate blijven groen. Tijdens de eerste UX-1B-CI-run faalde `trust-audit` op 6 `DRIVE_CONTEXT_ERROR`-meldingen (batterijmodellen MSA/HTA kregen via de vinder het label `Brandstoffilter`). Dat is verholpen met `visualExcludeTypesForContext()` en een regressietest; de tweede CI-run was 10/10 groen.

### Release PR #599 (UX-1B)

| Item | Bewijs |
|---|---|
| PR | #599 — UX-1B: visuele onderdeelvinder, MS 192 variantflow en conversiepresentatie |
| Head / CI | `31c3abe90fc79ed5f0047630b3cc6282e3ea81ef`; CI 10/10 groen (`quality-gate`, 6× `node-contract-shard`, `node-contract-tests`, `trust-audit`, `browser-e2e`) |
| Conflictcheck | `origin/main` `fce9b741` (alleen `BolOfferStore.js` wijziging) schoon gemerged; geen conflicten |
| Merge | Squash `366bb3f4a353fe026767a6dfad7eae362d328aa6` |
| Productie | `/api/version`: commit `366bb3f4`, environment `production`, database connected/persistent, schema 4; eerste live waarneming 2026-12-31T22:26:27.107Z; `deployed_at` bij eindcontrole 22:32:46.732Z |
| Codex Review | Niet aangevraagd (conform opdracht) |

## 2. Productievalidatie (echte browser)

Uitgevoerd in de cloudbrowser (Playwright/Chromium) tegen `https://www.stihldecoder.nl`, met telemetrie-requests geblokkeerd en zonder ooit op een affiliate-link te klikken. Bewijs: `output/ux1b/screenshots/prod-*.png`, samenvatting in `output/ux1b/ux1_release_production_verification.json`.

### Desktop 18/18 groen
- **NL modellen** (MS 192, MS 211, MS 260, MS 261, FS 65, TS 360, AP 500 S): commerciële acties, zoekveld, navigatie, geen horizontale overflow.
- **NL viewer**: MS 260 positie 1 → paneel → detail `/onderdeelnummer/41161215100/` en getrackte koopknop; MS 192 C-E variantviewer met echte nodes en juiste onderdeel-link; geen officiële STIHL-claim.
- **NL zoeken**: `MS 182 Griffschale` → `1148 791 0600`; `FS 65 Walbro` → `4170 120 0602`; `MS 260 carburateur` → 44 onderdeellinks.
- **NL onderdeelpagina** `11487910600`: 4 getrackte kooplinks en terugknop naar zoekresultaten.
- **NL machinepaspoort** AP 500 S zonder serienummer: actie `Serienummer toevoegen`, onderscheid Machinegarage/Machinepaspoort, geen serienummer verplicht.
- **DE**: FS 65 model + viewer (82 nodes), MS 260 viewer, zoekopdrachten (`1148 791 0600`, `4170 120 0602`) en no-results, onderdeelpagina met 2 kooplinks en terugknop, `/de/maschinenpass/` met onderscheid.
- **Affiliate-behoud:** bestaande kooplinks en trackingparameters aanwezig; buyable-snapshot vóór/na UX-1 gelijk (9.135 uniek / 25.037 ACTIVE; Amazon 8.380, eBay 16.657).

### Mobiel 6/6 groen (390×844)
- NL MS 192 en MS 260: navigatie, sticky mobiele CTA onderaan (y=783, hoogte 61), geen overflow.
- NL MS 192 C-E viewer: 3 secties, tot 160 positie-nodes in de grootste sectie, tik op node opent paneel, geen overflow.
- NL zoeken `MS 182 Griffschale`: 6 kooplinks, geen overflow.
- DE FS 65 mobiel: navigatie, sticky CTA zichtbaar, geen overflow.
- DE zoeken `MS 182 Griffschale`: 2 kooplinks, geen overflow.

### Screenshots (selectie)
`output/ux1b/screenshots/prod-nl-desktop-ms260-model.png`, `prod-nl-desktop-ms260-viewer.png`, `prod-nl-desktop-ms192-variant-viewer.png`, `prod-nl-desktop-passport-ap500s.png`, `prod-nl-desktop-search-ms182.png`, `prod-nl-desktop-search-fs65-walbro.png`, `prod-nl-desktop-part-11487910600.png`, `prod-de-desktop-fs65-model.png`, `prod-de-desktop-ms260-viewer.png`, `prod-de-desktop-search-ms182.png`, `prod-de-desktop-part-41701200602.png`, `prod-de-desktop-maschinenpass.png`, `prod-nl-mobile-ms192-model.png`, `prod-nl-mobile-ms192-viewer.png`, `prod-nl-mobile-ms260-model.png`, `prod-nl-mobile-search-ms182.png`, `prod-de-mobile-fs65-model.png`, `prod-de-mobile-search-ms182.png`.

### UX-1B productievalidatie (cloudbrowser, 22:30–22:34Z)

Bewijs: `output/ux1b/production_verification.json` en `output/ux1b/screenshots/ux1b-*.png`. Telemetrie-requests zijn afgevangen en met 204 beantwoord om productieanalyse niet te vervuilen; er is geen affiliatelink geopend.

- **NL MS 192 basis:** variantprompt zichtbaar met links `?variant=c_e#diagram-viewer` en `?variant=t#diagram-viewer`; onderdeelvinder aanwezig (2 typen); géén viewer (geen verzonnen posities).
- **NL MS 192 C-E:** viewer (162 posities) + onderdeelvinder met 7 typen; klik op bougie-hotspot toont kaart met OEM `0000 400 7011`, `Bougie Ngk Cmr6H`, compatibiliteit `STIHL MS 192 — MS 192 C-E`, getrackte Amazon.nl-/eBay.nl-koopknoppen en detailroute; viewerpaneel toont dezelfde compatibiliteit.
- **NL MS 260:** 8 typen; carburateur-hotspot toont 12 kaarten met 49 gekloonde getrackte kooplinks; eerste kaart `5910 893 6600` met `Compatibiliteit: STIHL MS 260 (basisuitvoering)`.
- **NL MS 440 viewer (`?diagram=4`):** positie `1128 162 1000` toont compatibiliteit en de zichtbare vervangingsrij `1128 162 1001` → `/onderdeelnummer/11281621001/`.
- **DE MS 192 C-E:** Duitse type-label `Zündkerze` (1 Teil), paneel `Kompatibilität: STIHL MS 192 — MS 192 C-E`, DE-detaillink `/de/ersatzteil/00004007011/`; viewerpaneel dezelfde compatibiliteit.
- **DE FS 65:** onderdeelvinder met Duitse disclaimer `keine offizielle STIHL-Zeichnung`.
- **Mobiel 390×844:** NL MS 192 C-E: typeknop 116px hoog (≥44px), paneel zichtbaar, geen overflow; DE MS 192 C-E: interactie en geen overflow; NL MS 192 modelpagina: sticky CTA op y=783 en navigatie intact.
- **Telemetrie:** consent-gated `parts_visual_type_click` afgevangen met alleen grove velden (`model_slug: ms-260`, `page_type: model_parts`, `placement: parts_visual_finder`, `action_context: carburetor`; `part_number/provider/marketplace: null`), geen serienummer.
- **Behoud affiliate-aanbiedingen:** buyable-snapshot vóór UX-1B (`fce9b741`) en erna identiek: 9.135 unieke koopbare onderdelen, 25.062 ACTIVE (Amazon 8.380, eBay 16.657, Bol.com 25). De 25.037 ACTIVE uit de UX-1-release zijn dus uitgebreid met 25 Bol.com-aanbiedingen zonder verlies.

## 3. Diagramdata verklaard

Bron: `scripts/ux1b_diagram_data_audit.mjs` → `output/ux1b/diagram_data_audit.json` (leesbaar tegen `data/stihl_database.db` + productiesnapshot 21:40:10Z; positie-regel: `PartNormalizer.isMeaningfulDiagramPosition`, alleen numerieke posities).

### Kerncijfers

| Grootheid | Aantal |
|---|---:|
| Unieke catalogusonderdelen (OEM-nummers) | **18.480** |
| Fitmentrelaties totaal | **181.394** |
| — basisvariant (`base`) | 110.514 |
| — variantgebonden | 70.880 |
| — scope `EXACT_CONFIGURATION` / `EXACT_VARIANT` / `BASE_MODEL_CONFIRMED` | 90.171 / 34.971 / 56.252 |
| Modellen met variantrijen / model-variantparen | 372 / 491 |
| Fitmentrijen met betekenisvolle positie | 173.475 |
| Unieke OEM-nummers met minstens één betekenisvolle positie | **16.934** |
| Unieke model-onderdeelcombinaties met positie (globaal) | 107.898 |
| Unieke onderdeel+positie-combinaties (globaal) | 42.094 |
| Unieke model+sectie+positie+onderdeel-koppelingen (alle fitments) | 114.573 |
| **Legacy UX-1 basisweergave:** modellen / drawbare secties / positiekoppelingen / som unieke onderdelen per model | 253 / 845 / **43.431** / **42.569** |
| **Viewer alle weergaven:** weergaven / modellen / drawbare view-secties | 534 / 342 / 1.622 |
| Unieke getoonde OEM-nummers in viewer / model-onderdeelcombinaties | 10.071 / 56.540 |
| Koopbare onderdelen (productiesnapshot) | **9.135** uniek / **25.037** ACTIVE |
| Koopbaar én betekenisvolle positie / koopbaar én viewer-getoond | 8.509 (93,15%) / 7.118 |
| Supersessierelaties totaal / publiek actief / actief in catalogus | 24 / 11 / 11 |

### Waarom 42.569 groter is dan 18.480
`42.569` is de **som over modellen** van het aantal unieke onderdelen in drawbare secties van de basisweergave. Hetzelfde OEM-nummer dat op meerdere modellen voorkomt, telt daarin meerdere keren. Het is dus een aantal **model-onderdeelcombinaties**, geen wereldwijd uniek onderdelaantal. Wereldwijd uniek met een betekenisvolle positie is **16.934** (van de 18.480 catalogusnummers; de rest heeft alleen een placeholder/geen positie). Alle model-onderdeelcombinaties met positie (inclusief niet-drawbare secties en varianten) zijn 107.898.

### Waarom 43.431 afwijkt van 42.569
`43.431` telt unieke combinaties van **onderdeelnummer + positienummer per drawbare sectie per model** in de basisweergave. Het verschil van **862** ontstaat doordat een onderdeel binnen hetzelfde model op meer dan één positie kan staan. Ook hier telt dezelfde combinatie per model opnieuw; wereldwijd zijn er 42.094 unieke onderdeel+positie-combinaties.

### OEM-nummers, variantrelaties, posities en koopbaarheid
- **OEM-nummer:** 18.480 unieke canonieke onderdeelnummers.
- **Variantrelatie:** 181.394 fitmentrijen, waarvan 70.880 variantgebonden over 491 model-variantparen; varianten hebben eigen onderdelen en posities (bijv. MS 192 C-E en MS 192 T).
- **Diagrampositie:** 173.475 fitmentrijen met numerieke positie; 16.934 unieke onderdelen; 42.094 unieke onderdeel+positie-combinaties.
- **Koopbaar:** 9.135 onderdelen met een geldige ACTIVE-aanbieding; 8.509 daarvan hebben een positie. Een positie of fitment is dus géén garantie voor een kooplink.

### Controle juiste machinevariant en onderdeel
De audit controleert elke getekende positie in elke viewerweergave tegen de ruwe fitmentrijen van hetzelfde canonieke model en dezelfde variant (of configuratie), inclusief positienummer: **534 weergaven, 91.959 getekende posities, 0 afwijkingen**. De bestaande regel dat de basispagina van een model als `MS 400 C-M` de eigen afgeleide variantrijen meeneemt, is apart geteld (1.527 nodes) en is geen afwijking. Van de 253 modellen in de oude basisstatistiek naar 342 modellen met viewer in alle weergaven komt door de variantweergaven (o.a. MS 192).

### Prioriteitsmodellen (uit de audit)

| Model | Basisonderdelen | Basis drawbare secties | Variantweergaven met viewer | Unieke getoonde onderdelen (alle weergaven) |
|---|---:|---:|---|---:|
| MS 170 | 200 | 3 | 2-MIX, C-E | 237 |
| MS 180 | 188 | 6 | 2-MIX, C-B, C-BE | 245 |
| MS 192 | 19 | 0 | C-E (162 posities), T (161 posities) | 197 |
| MS 211 | 210 | 2 | C-BE | 238 |
| MS 260 | 292 | 10 | C-B | 248 |
| MS 261 | 247 | 9 | C-BM, C-M VW, C-M, C, C-BE | 336 |
| FS 65 | 93 | 1 | — | 82 |
| FS 55 | 389 | 18 | 2-MIX, C-E, R, RC-E, T | 346 |
| FS 85 | 367 | 15 | R, T | 370 |
| TS 360 | 308 | 2 | — | 297 |

## 4. Echte onderdelentekeningen — P0

Bron: `scripts/ux1b_diagram_sources.mjs` → `output/ux1b/diagram_sources.json`.

### Inventarisatie en rechten
- **GHS-configuraties:** 3.143 configuratieregels, 2.377 met diagram-URL, 2.376 unieke URL's (alle `www.gardenhirespares.co.uk`), status **RIGHTS_UNKNOWN**, **0 publiceerbaar**. Niets gedownload of gehotlinkt. Eerdere steekproef (Phase 77B, 30 assets) vond 16 placeholder-kandidaten ("image coming soon").
- **Lokale archieven:** de werkstationpaden zijn in deze cloudomgeving niet gemount; `resolveKnowledgeBank()` geeft `ACCESS_UNAVAILABLE` (`WINDOWS_PATH_NOT_MOUNTED`), niet "afwezig". De private cloud-bank `gel2701/stihl-knowledge-bank-derived` is hier niet gekoppeld.
- **STIHL Dealer Portal / API / 2026 Internet Policy:** portal- en API-voorwaarden geven geen openbaar publicatierecht op IPL-tekeningen; de dealer-internetpolicy licentieert dealerkanalen, niet een onafhankelijke site. Schriftelijke toestemming ontbreekt.
- **ARI PartSmart / LeadVenture DataSmart:** mogelijke commerciële feedroute, maar publiek niet bevestigd dat STIHL IPL-artwork met sublicentierecht voor openbare weergave is inbegrepen. Niet gebruikt zonder schriftelijke bevestiging.
- **Conclusie:** 0 officiële of derde-partij tekeningen publiceerbaar; geen officiële integratie of geautoriseerde leveranciersdiagrammen beschikbaar.

### Eigen pilot (geleverd)
- **9 eigen pictogrammen** van onderdeeltypen: bougie, luchtfilter, brandstoffilter, carburateur, zaagketting, zaagblad, starter, kettingwiel, maaiblad (NL + DE labels).
- **Geen officiële STIHL-tekening, geen machinegeometrie en geen catalogusposities.** De klikbare pictogrammen zijn onderdeeltype-hotspots; de koppeling komt uitsluitend uit bestaande bewezen fitments van de huidige model-/variantweergave. Niets verzonnen.
- **Herkenbare onderdelen per prioriteitsmodel** (over basis + varianten, bron `diagram_sources.json`):

| Model | Herkende onderdeeltypen | Herkende unieke onderdelen | Waarvan koopbaar |
|---|---:|---:|---:|
| MS 170 | 8 | 25 | 22 |
| MS 180 | 8 | 26 | 23 |
| MS 192 | 8 | 23 | 22 |
| MS 211 | 8 | 23 | 21 |
| MS 260 | 8 | 41 | 34 |
| MS 261 | 7 | 23 | 21 |
| FS 65 | 2 | 2 | 2 |
| FS 55 | 7 | 74 | 58 |
| FS 85 | 7 | 17 | 17 |
| TS 360 | 3 | 4 | 4 |

**MS 192:** de basisweergave (19 onderdelen zonder posities) toont een duidelijke variantkeuze (`C-E` / `T`) en de onderdeelvinder op basis van de bewezen basisonderdelen; de variantweergaven `c_e` en `t` tonen de viewer (162 respectievelijk 161 posities) plus 7 onderdeeltypen in de vinder. Compatibiliteitslabel: `STIHL MS 192 — MS 192 C-E` respectievelijk `STIHL MS 192 — MS 192 T`.

## 5. Commerciële presentatie

- **Viewerpaneel** bij het aanwijzen van een positie toont direct: positie, onderdeelbenaming, OEM-nummer, **compatibiliteit** (model + variant), **vervangingsnummer** (publieke supersessie, 11 actief; bijv. MS 440 `1128 162 1000` → `1128 162 1001`, bron `TI_37_2001_02_01_01`), directe koopknoppen en de detailroute.
- **Onderdeelvinder** toont per pictogramkaart dezelfde vijf zaken; de koopknoppen worden gekloond uit `[data-diagram-part-buy]` van de bestaande server-gerenderde onderdeelrij. Zo blijven de bestaande matchingregels, Two-Gate, affiliate-tags en bestaande aanbiedingen leidend.
- **Kortere route:** aanwijzen/klikken op type → direct kaart met OEM/naam/compatibiliteit/vervanging/koopknop; maximaal 12 kaarten per type in het paneel, met verwijzing naar de rest van de tabel en no-JS fallback naar de bestaande tabel.
- **Geen wijziging** aan aanbiedingsregisters, affiliate-engine, Two-Gate, Amazon-levering, tracking-ID's of ACTIVE-aanbiedingen. `npm run test:gate` 7/7 groen; productie buyable ongewijzigd.

## 6. Clarity en conversiemeting

Bron: `scripts/ux1b_clarity_measure.mjs` → `output/ux1b/clarity_measure.json`; meetmoment `output/ux1b/deployment_moment.json`; verse export `output/ux1b/clarity_export_24h_after_ux1.json`.

- **Meetmoment:** UX-1B deploy `366bb3f4` op **2026-12-31T22:26:27.107Z** (eerste live waarneming; `/api/version` production, database connected/persistent). Het eerdere UX-1-meetmoment (`d4f36cef`, 21:37:34Z) staat in de historie van `deployment_moment.json`; de parallelle Bol.com-release (`fce9b741`, 22:20:52Z) voegde 25 ACTIVE-aanbiedingen toe zonder unieke koopbare onderdelen te wijzigen.
- **Pre-deploy Clarity-baseline** (72-uursvenster, captured 2026-12-31T00:16:38Z): 36 sessies, **dead clicks 22,22%**, **quick backs 27,78%**, script errors 0%. Dit is de laatste beschikbare Clarity-snapshot en ligt vóór zowel UX-1 als UX-1B.
- **Verse connected-app-export** (1 dag, captured 21:53:08Z): 7 sessies in het rollende 24-uursvenster (5 mobiel, 1 tablet, 1 pc; dead clicks 42,86%, quick backs 0%, script errors 14,29%). Dit venster bevat sessies van vóór de deploy en kan niet op het deploytijdstip worden gesplitst; het is daarom geen post-deploy-meting.
- **Productie-Clarity-sync** (`/api/database-monitor/clarity-summary.json`) staat nog op `last_success_at` 00:16:38Z (dagelijkse sync); `captured_at` is vóór de deploy. Nieuwe sessies na deploy: **0** volgens deze snapshot.
- **Eerste-partij telemetrie** (`/api/database-monitor/analytics-summary.json`, 22:33Z): **501 events** meer dan de baseline-opname 21:31Z (796.679 → 797.180), **+37 weergaven van model-onderdelenpagina's**, **0 extra affiliateklikken** (2.904 → 2.904). Deze delta loopt deels vóór de UX-1B-deploy (21:31–22:26Z) en is geen zuivere post-deploy conversiemeting.
- **Vergelijkingsstatus:** `INSUFFICIENT_POST_DEPLOY_SESSIONS` — 0 van de vereiste 100 nieuwe sessies na deploy. Doelstellingen (dead clicks <10%, quick backs <15%, meetbaar meer affiliateklikken) zijn **niet** als behaald gerapporteerd.
- **Te meten zodra 100 nieuwe sessies beschikbaar zijn:** viewergebruik (`parts_diagram_open`), positieklikken (`parts_diagram_position_click`), onderdeeltype-klikken (`parts_visual_type_click`), geslaagde zoekopdrachten (`parts_search_success`), bezoeken koopopties (`buy_options_view`), werkelijke affiliateklikken (`affiliate_click`, gescheiden van overige externe links) en conversie per model/paginatype (`by_model_ctr`, `by_page_type`). Opnieuw uitvoeren: `UX1B_FETCH_PRODUCTION=1 node scripts/ux1b_clarity_measure.mjs` na de volgende Clarity-sync.

## 7. Technische wijzigingen UX-1B

- `src/components/PartsVisualFinder.js` (nieuw): 9 eigen SVG-pictogrammen, NL/DE classificatie, server-side groepering uit alleen bewezen fitments, paneel met naam/OEM/compatibiliteit/vervanging/gekloonde koopknoppen, no-JS fallback, consent-gated `parts_visual_type_click`. Drive-contextfilter (`visualExcludeTypesForContext`): batterijmodellen tonen geen benzine-onderdelen (bougie/carburateur/brandstoffilter/starter), trimmers geen zaagketting/zaagblad/kettingwiel, kettingzagen geen maaiblad; dit voorkomt contextfouten zoals de trust-audit `DRIVE_CONTEXT_ERROR` op MSA/HTA-modellen.
- `src/components/PartsDiagramViewer.js`: optie `variantLabel`; paneel toont compatibiliteit en verborgen vervangingsnummer-rij; `compat`/`replacement`/`replacement_url`/`supersession_source` in viewer-JSON.
- `src/parts/PartCatalogResolver.js`: `resolvePublicSupersession()` + `superseded_by`/`supersession_source_document` in beide publieke mappings; alleen publiek actieve supersessies.
- `src/components/ModelPartsPageTemplate.js` en `src/components/de/GermanPages.js`: viewer-compatibiliteit, onderdeelvinder (NL/DE), variantprompt voor modellen met varianten zonder gekozen variant (MS 192).
- `src/components/AnalyticsTracker.js`, `src/components/SiteAnalytics.js`, `server.js`: `parts_visual_type_click` toegevoegd aan allowlists, zonder PII/serienummers.
- Tests: `tests/ux1b_visual_parts.test.js` (9/9 groen), geregistreerd in `tests/run_current_production_tests.js`.
- Scripts: `scripts/ux1b_diagram_data_audit.mjs`, `scripts/ux1b_diagram_sources.mjs`, `scripts/ux1b_clarity_measure.mjs`, `scripts/ux1b_production_verify.mjs` (cloudbrowser-validator; lokaal geblokkeerd door ontbrekende systeembibliotheek `libglib-2.0.so.0`).

### Checks
- `node --check` op alle gewijzigde bestanden: groen.
- `tests/ux1b_visual_parts.test.js`: 9/9; `tests/ux1_commercial_conversion.test.js`: 12/12; `tests/phase61d_diagram_honesty.test.js`: groen; `tests/de_international_parity.test.js`: 8/8; `tests/bol_affiliate_integration.test.js`: 4/4; `npm run test:gate`: 7/7.
- **Trust-audit:** de eerste CI-run faalde op 6 `DRIVE_CONTEXT_ERROR`-meldingen (MSA 160 C-B, MSA 220 C-B, MSA 200 C-B, HTA 66, HTA 86, MSA 161: `Brandstoffilter`-label op batterijmodellen). Oorzaak: een bewezen fitment `Zuigkop` op die modellen werd door de vinder als `Brandstoffilter` gelabeld. Verholpen met `visualExcludeTypesForContext()` (batterij: geen bougie/carburateur/brandstoffilter/starter; trimmer: geen zaagketting/zaagblad/kettingwiel; kettingzaag: geen maaiblad) en een regressietest; de tweede CI-run was 10/10 groen inclusief `trust-audit`.
- Lokale Playwright kon niet starten (geen `libglib-2.0.so.0`); productievalidatie is daarom met de cloudbrowser uitgevoerd (12/12 UX-1B-controles + 18/6 UX-1-controles). De lokale volledige trust-audit is ter diagnose gedraaid (6 contextfouten gevonden en verholpen); de CI-trust-audit is leidend en groen.
- Geen eBay API-calls uitgevoerd; geen affiliate-klikken of testaankopen.

## 8. Blokkades en vervolg

1. **Officiële tekeningen:** geblokkeerd op schriftelijke toestemming van STIHL of een geautoriseerde feed met publicatierecht; lokale archieven zijn vanuit deze cloudomgeving niet bereikbaar. Eigen pictogrammenpilot is de werkende, juridisch schone route.
2. **Clarity-vergelijking:** wacht op de volgende dagelijkse sync en/of 100 nieuwe sessies na het deploymentmoment; daarna `UX1B_FETCH_PRODUCTION=1 node scripts/ux1b_clarity_measure.mjs` en de eerste brede vergelijking rapporteren.
3. **UX-1B-release:** afgerond — PR #599 CI 10/10 groen, squash `366bb3f4`, live op productie (eerste waarneming 22:26:27Z, `/api/version` production/database connected/persistent, schema 4) en productiegevalideerd (12/12 controles, 0 paginafouten, 0 geopen affiliate-links). De documentatie-afronding (rapport, coördinatie, releaseprotocol) loopt via een kleine docs-PR op `main`; de productiecode blijft `366bb3f4`.
