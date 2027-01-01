# UX-2 — Commercial Conversion & Visual Parts Catalog Report

**Datum:** 2027-01-01
**Repository:** `gel2701/stihl-decoder`
**Branch:** `freebuff/ux2-conversion-catalog` (vanaf `origin/main` `f23e6f8b`)
**Scope:** commerciële gebruikersroute, visuele onderdelencatalogus, GSC-conversieaudit + acquisitiehandoff, Clarity-gedragsanalyse met fixes, commerciële KPI's en releasevalidatie.

## 0. Samenvatting

- **Commerciële route:** uniforme koopknoppen voor Amazon, eBay en Bol.com (NL/DE), Bol.com overal als `Bol.com` herkenbaar, onderscheidende variantlabels bij meerdere aanbiedingen van dezelfde marktplaats, eerlijke zoekmodus zonder bevestigd direct aanbod, mobiele sticky koop-CTA op NL- en DE-onderdeelpagina's, concrete modelnamen in zoekresultaten en directe model-naar-positiediagram-links.
- **Visuele catalogus:** van 9 naar 15 eigen technische onderdeeltype-illustraties (nieuw: zuiger, cilinder, koppeling, oliepomp, ontsteking, uitlaatdemper) met NL/DE-labels en drive-contextuitsluitingen. Positiediagram toont nu ook onderdeelnamen en tooltips; onderdeelnamen in het vinderpaneel zijn klikbaar. Geen officiële tekeningen, geen verzonnen geometrie of posities.
- **GSC:** live GSC-sync blijft geblokkeerd (`BLOCKED_NO_CREDENTIALS`). Op de laatste final export (2–29 nov 2026) zijn 238 commerciële kandidaten geclassificeerd en de 100 belangrijkste doorgerekend: 95 vindbaar, 95 met directe kooproute, 95 met begrijpelijke technische data, 95 met snellere route, 93 met alternatieven. 15 onderdeeltargets, 11 model-coverage-targets en 3 zoektargets zijn als acquisitiehandoff opgeleverd.
- **Clarity/gedrag:** nieuwe sessies na UX-1B zijn niet exact te isoleren uit rolling 72u-vensters; de 100-sessiesdrempel is niet gehaald (GA4: 9 sessies op 1 januari, onvolledige dag). Zichtbare concrete problemen zijn direct gerepareerd (statische paneelnamen, misleidende koopkop bij zoek-only, ontbrekende mobiele CTA, onduidelijke Bol.com-branding, desktop-modelnamen).
- **Commerciële KPI's:** 2.904 affiliateklikken all-time (2.863 Amazon / 41 eBay / 0 Bol.com); 107 klikken in 28 dagen op 507 GA4-sessies = **21,1 klikken per 100 sessies** (indicatieve bronmix, geen bevestigde verkopen). Sinds de UX-1B-snapshot zijn 0 nieuwe affiliateklikken gemeten. `confirmed_commissions.available=false` (`UNKNOWN_NO_REPORT`): geen bevestigde verkopen of commissies.
- **Inventaris:** 9.138 unieke koopbare onderdelen (NL 7.801 / DE 6.089 / beide 4.752), 25.082 ACTIVE aanbiedingen (Amazon 8.380, eBay 16.657, Bol.com 45). Geen bestaande ACTIVE-aanbiedingen, Two-Gate-regels, tracking-ID's of affiliate-engine gewijzigd.

## 1. Commerciële gebruikersroute

### Doorgevoerde verbeteringen

1. **Uniforme koopknoppen** (`src/affiliate/OfferCtaCopy.js`, `src/components/MarketplaceButtons.js`, `src/affiliate/Attribution.js`)
   - NL: `Bekijk op Amazon`, `Bekijk op eBay`, `Bekijk op Bol.com`.
   - DE: `Bei Amazon ansehen`, `Bei eBay ansehen`, `Bei Bol.com ansehen`.
   - Zelfde oranje primary-knopstijl en minimaal 44 px touch target voor alle directe aanbiedingen.
   - Productlabels (`Origineel STIHL`, `Aftermarket`, `Onderhoudsset`; DE `Original STIHL`, `Wartungsset`) blijven apart zichtbaar; onderhoudssets krijgen dezelfde uniforme knoptekst.
   - `Bol.com` is de weergavenaam in attribution, kaarten, ID-regel (`Bol.com-ID`) en linktekst; oude `Koop bij Bol`-tekst is verwijderd.
2. **Onderdeelpagina** (`src/components/PartDetailPageTemplate.js`)
   - Quick-buy-kop is `Zoek dit onderdeel online` wanneer er geen bevestigd direct aanbod is; `Direct bestellen` alleen bij een echte directe koopoptie. Geen misleidende "prijs en beschikbaarheid"-belofte bij zoeklinks.
   - Bij meerdere directe aanbiedingen van dezelfde marktplaats krijgt elke knop een variantlabel (merk/verkoper, anders aanbiedingsnummer), zodat drie keer `Bekijk op Amazon` niet meer identiek is.
   - **Mobiele sticky koop-CTA** (`Bekijk koopopties (N)` of `Bekijk geschikte modellen`) met verbergen bij cookiebanner, NL en DE.
   - Modelnamen in de sectie Geschikte modellen zijn aanklikbaar; bij gedocumenteerde positie is er een extra link `Bekijk positiediagram →` naar `#diagram-viewer`.
   - De sectiekop gebruikt nu dezelfde directe-aanboddetectie als de kaarten, zodat eBay/Bol.com-directe aanbiedingen ook als `Waar te koop` tellen.
3. **Zoekresultaten** (`src/components/PartsDiscoveryPageTemplate.js`)
   - Exacte match toont concrete modelnamen (eerste 4 + `+N`) naast het aantal.
   - Desktop-tabel toont nu concrete modelnamen (eerste 3 + `+N`, volledige lijst in `title`) en gebruikt correct `1 model` / `N modellen`.
   - Mobiele kaarten behouden hun modelnamen; NL/DE-pariteit blijft behouden (DE zoekpagina toonde al modelnamen).
4. **Visuele onderdelenzoeker** (`src/components/PartsVisualFinder.js`)
   - Onderdeelnaam in het geselecteerde paneel is nu een link naar de onderdeelgegevens (voorheen statische tekst; mogelijke dead click).
   - Paneel blijft koopknoppen klonen uit de bestaande server-rij; geen tweede affiliate-engine.
5. **Positiediagram** (`src/components/PartsDiagramViewer.js`)
   - Elke node heeft nu een `<title>`-tooltip en een zichtbaar naamlabel onder het positienummer (alleen uit bestaande geverifieerde catalogusposities; geen nieuwe geometrie).
   - Panelen/links en bestaande telemetrie (`parts_diagram_open`, `parts_diagram_position_click`) blijven intact.
6. **Duitse pariteit** (`src/components/de/GermanPages.js`, `GermanPassportLocalizer.js`)
   - DE-onderdeelpagina heeft `id="kaufoptionen"`, `id="kompatible-modelle"` en dezelfde mobiele sticky CTA; DE-koopblokken gebruiken dezelfde uniforme knoppen via `renderGermanOfferBlock`.
   - Client-fallbackcopy voor eBay/Bol.com is toegevoegd aan de Duitse localizer.

### Behoud van bestaande contracten

- Centrale affiliate-engine en goedgekeurde matchingregels ongewijzigd; alleen presentatieteksten en routering.
- Geen wijziging aan ACTIVE-aanbiedingen, Two-Gate-verificatie, Amazon lokale levering, tracking-ID's of `withAffiliateAttribution`.
- Geen eBay API-calls uitgevoerd; geen affiliate-links geopend; geen testaankopen of gesimuleerde klikken.
- Betrokken bestaande tests zijn bijgewerkt voor de nieuwe uniforme CTA-tekst; nieuwe suite `tests/ux2_conversion_catalog.test.js` (9/9 groen) borgt de nieuwe contracten.

## 2. Visuele onderdelencatalogus

### Uitbreiding eigen illustraties

`VISUAL_PART_TYPES` bevat nu **15** eigen technische SVG-illustraties (was 9):

| Nieuw type | NL-label | DE-label | Matcht o.a. | Uitgesloten op batterijmachines |
|---|---|---|---|---|
| `piston` | Zuiger | Kolben | piston, zuiger, kolben | ja |
| `cylinder` | Cilinder | Zylinder | cylinder, cilinder, zylinder | ja |
| `clutch` | Koppeling | Kupplung | clutch, koppeling, kupplung | ja |
| `oilpump` | Oliepomp | Ölpumpe | oil pump, oliepomp, ölpumpe | nee (batterij-kettingzaag heeft een oliepomp) |
| `ignition` | Ontsteking | Zündung | ignition module/coil, ontstekingsmodule, zündspule | ja |
| `muffler` | Uitlaatdemper | Schalldämpfer | muffler, exhaust, uitlaatdemper, auspuff | ja |

- Bestaande 9 typen en hun id's blijven behouden; de bestaande test is bijgewerkt naar 15 typen.
- Paneelnamen zijn klikbaar; de finder blijft ongewijzigd alleen onderdelen tonen die al als bewezen fitment in de huidige model/variantweergave zitten.
- Drive-context: batterijmachines sluiten benzine-onderdelen (bougie, carburateur, brandstoffilter, starter, ontsteking, uitlaatdemper, zuiger, cilinder, koppeling) uit; bosmaaiers geen zaagketting/zaagblad/kettingwiel; kettingzagen geen maaiblad.

### Officiële tekeningen, lokale archieven en rechten

- **Lokale archieven/kennisbank:** `node scripts/wave8i_knowledge_recovery.mjs` gaf `KNOWLEDGE_BANK_ACCESS_UNAVAILABLE`; in de repository staan geen officiële STIHL-diagramafbeeldingen (alleen eerdere outputscreenshots). Herhaalde bronaudit is daarom achterwege gelaten.
- **Rechtenroute (concreet, geen publicatie zonder toestemming):**
  - STIHL: schriftelijke toestemming voor gebruik van onderdelenlijsten/tekeningen via `info@stihl.de` en `kundenservice@stihl.de`; leveranciers-/servicepartnerschap of geautoriseerde PartsSmart/DataSmart-feed via STIHL en LeadVenture/ARI.
  - Affiliatepartner: STIHL DE Awin-programma (20646) via `stihl@xpose360.de` voor toestemming/afstemming over merkmaterialen; bestaande affiliateproviders (Amazon/eBay/Bol.com) leveren geen officiële STIHL-tekeningen.
  - Er is geen bevestigde toestemming of feedovereenkomst binnengekomen; er is geen outreach verstuurd en geen officieel materiaal gepubliceerd. Dit blijft een owner-/acquisitieactie.
- **Eigen illustraties:** alleen generieke technische onderdeeltype-illustraties en schematische positieweergave op basis van geverifieerde catalogusposities; geen verzonnen geometrie, positiekoppelingen of officiële STIHL-claim.

## 3. GSC-gestuurde conversie

### Databron en beperking

- **Live GSC-sync geblokkeerd:** `node scripts/phase104c_gsc_sync.mjs` gaf exit 2 met `BLOCKED_NO_CREDENTIALS` (benodigd: `GSC_SERVICE_ACCOUNT_JSON`, `GSC_CLIENT_EMAIL`, `GSC_PRIVATE_KEY` of OAuth-refresh). Log: `output/ux2/gsc_sync_attempt.log`. Er zijn geen live GSC-cijfers geclaimd.
- **Gebruikte GSC-export:** `data/gsc/gsc_export_2026-11-02_2026-11-29.json` (property `sc-domain:stihldecoder.nl`, bron HYPD, 318 queries; property-totalen 143 klikken / 4.002 impressies, alleen query-dimensie).
- **Actuele cross-check:** GA4 (connected app, property `properties/551280812`) 4 dec 2026–1 jan 2027: 507 sessies / 445 gebruikers / 241 engaged / 1.058 pageviews; organisch NL 111, BE 27, DE 86; 137 organische landingspagina-rijen. Top: `/` 28, `/onderdeelnummer` 11, `/de/serienummer` 10, startgids 7, `/bladblazers/br-600` 5, `/de/bladblazers/sh-85` 5. Bewijs: `output/ux2/ga4_evidence.json`.

### Auditresultaat (top 100 commerciële queries)

Script: `scripts/ux2_conversion_audit.mjs` → `output/ux2/gsc_conversion_audit.json` (per query: vindbaarheid, directe koopmogelijkheid, technische data, snellere route, alternatieven, ontbrekende marktplaatsen).

- 318 GSC-rijen → **238 commerciële kandidaten** → **100 doorgerekende zoekopdrachten** (76 model, 17 exact onderdeelnummer, 4 component, 2 model+component, 1 niet-gematcht model).
- **Vindbaar:** 95/100. **Directe koopmogelijkheid:** 95/100. **Technische gegevens begrijpelijk:** 95/100. **Snellere route:** 95/100. **Alternatieven:** 93/100.
- 17 exacte onderdeelnummers: 15 hadden al een directe koopoptie; 2 niet.
- Onderdeelnummers in de audit hadden bestaande koopbaarheid via Amazon (12), eBay (15) en Bol.com (2).

### Acquisitiehandoff

- Bestanden: `output/ux2/gsc_acquisition_handoff.json` en `output/ux2/GSC_ACQUISITION_HANDOFF.md`.
- **15 onderdeeltargets** (waarvan 1 hoge prioriteit, 2 zonder enige directe aanbieding), **11 model-coverage-targets** en **3 zoektargets**.
- Ontbrekende marktplaatsen over part-targets: **Bol.com 14, eBay.nl 9, Amazon.nl 6**.
- Handoff bevat per target: onderdeelnummer/naam, GSC-query's, impressies/klikken, bestaande marktplaatsen/providers, ontbrekende marktplaatsen/providers, prioriteit en landing-URL. Kandidaten hanya; bestaande Two-Gate/ACTIVE/leveringsregels en affiliate-engine blijven leidend. Geen bestaande registers of queues overschreven.

## 4. Clarity en gedragsanalyse

### Exacte nulmetingen en deployments

| Moment | Tijd (UTC) |
|---|---|
| UX-1 deploy | 2026-12-31 21:37:34 |
| UX-1B deploy | 2026-12-31 22:26:27 |
| Productie-snapshot Clarity (00:38Z) | 2027-01-01 00:38:01 (2,19 u na UX-1B) |
| Connected Clarity 3-daagse export | 2027-01-01 17:32 (19,1 u na UX-1B) |
| GA4-meting | 2027-01-01 17:34 |

### Waargenomen Clarity-cijfers

- **Productie-snapshot 00:38Z** (rolling 72u, overlapt pre-deploy): 35 sessies (1 bot), dead clicks 28,57%, quickbacks 22,86%, script errors 2,86%, scroll-diepte 34,16.
- **Connected 3-daagse export 17:32Z** (rolling 72u, overlapt pre-deploy): 30 sessies / 25 unieke gebruikers (24 mobiel, 5 pc, 1 tablet), dead clicks 26,67% (8 sessies, 27 kliks), quickbacks 16,67%, script errors 3,33%, rage/excessive scroll 0%, scroll-diepte 33,96; landen NL 15 / DE 8 / BE 5 / AT 1 / US 1. Bewijs: `output/ux2/clarity_connected_evidence.json`.
- **Dead-click-pagina's:** homepage (7 sessies/3 kliks), NL MS 192 `/onderdelen/` (2/3 en 1/4), DE MS 182 `/ersatzteile/` (1/3), DE HS 80 handleidingen-anker (1/5, tablet), DE FS 65 (`/` 1/1), AP 500 S `/onderdelen/` (1/1), DE `/ersatzteil/11480074101/` (1/1), DE MS 182 `/` (1/1), paspoort `#maak=ap-500-s` (1/2), startgids (3/1), `/#decoder` (1/1).
- **Post-deploy sessies:** niet exact splitsbaar uit rolling vensters. GA4 dagcijfers: 30 dec 14 (10 mobiel/4 desktop), 31 dec 42 (10 mobiel/31 desktop/1 tablet; bevat pre-deploy), 1 jan 9 (4 mobiel/5 desktop; onvolledige dag tot 17:34Z). De **100-nieuwe-sessiesdrempel is niet gehaald** (`threshold_100_new_sessions_reached=false`).

### Concrete fixes zonder op 100 sessies te wachten

1. Statische onderdeelnaam in het vinderpaneel → klikbare link naar de onderdeelpagina (dead-click-affordance weggenomen).
2. Zoek-only onderdeelpagina's → eerlijke kop `Zoek dit onderdeel online` en geen `Direct bestellen`-belofte.
3. Mobiele bediening → sticky koop-CTA op NL/DE-onderdeelpagina's; vinderraster 5 kolommen op desktop; touch targets ≥44 px behouden.
4. Bol.com → uniforme CTA `Bekijk op Bol.com` en `Bol.com`-branding/ID; geen losse `Koop bij Bol`/`Bol-ID` meer.
5. Zoekresultaten → modelnamen op desktop en in exacte-matchbanner; `1 model`/`N modellen`-grammatica.
6. Navigatie → geschikte modellen linken naar onderdelen en (waar positie bewezen) direct naar `#diagram-viewer`; viewer-node labels/tooltips.
7. Aanvullend: client-fallbackcopy en DE-localizer bijgewerkt voor eBay/Bol.com.

Clarity's geaggregeerde URL-export bevat geen elementselector; daarom zijn geen niet-aantoonbare klikdoelen "op goed geluk" verwijderd. Resterende dead clicks op homepage/startgids/paspoort vragen 100+ nieuwe sessies of een element-heatmap-export voor gerichte vervolgfixes.

## 5. Commerciële prestaties

Bewijs: `output/ux2/conversion_metrics.json` (script `scripts/ux2_conversion_metrics.mjs`).

### Affiliateklikken versus bevestigde verkopen

- **Bevestigde verkopen/commissies:** `confirmed_commissions.available=false`, `revenue_status=OUTBOUND_CLICK_UNCONFIRMED`, `data_status=UNKNOWN_NO_REPORT`, `confirmed_sales=null`. Er zijn **geen** bevestigde verkopen of commissies gemeten; alleen outbound affiliateklikken.
- **Affiliateklikken all-time (eerste partij):** 2.904 (Amazon 2.863 / eBay 41 / Bol.com 0).
- **28 dagen:** 107 klikken (Amazon 68, eBay 39; amazon.nl 35, amazon.de 33, ebay.nl 25, ebay.de 14; 261.002 paginaweergaven).
- **Sinds UX-1B-snapshot (22:33Z):** 0 nieuwe affiliateklikken (totaal blijft 2.904); laatste 24u 0; laatste 7d 2 (1 Amazon.nl, 1 eBay.de).
- **Klikken per 100 sessies:** 107 eerste-partijklikken / 507 GA4-sessies (28d) = **21,1 per 100 sessies** (indicatief wegens verschillende bronnen; geen unieke bezoekersratio).
- **Koopoptieweergaven per 100 sessies:** 0 `buy_options_view`-events in GA4 (30 dec–1 jan, 65 sessies) = **0,0 per 100 sessies**; `buy_options_view` staat wel op de eerste-partij allowlist en in partdetail-tracking, maar de monitoraggregatie exposeert geen aparte teller. Alleen 2 `part_detail_view`-events waargenomen; dit KPI is daarom nog beperkt instrumenteerbaar.
- **Succesvolle zoekopdrachten (GA4 30 dec–1 jan):** 13 `parts_search`-events (4 sessies), 10 `parts_search_success` (3 sessies), 2 `parts_search_no_results` (2 sessies) → **76,9% succesratio op eventniveau** (kleine aantallen). Eerste partij: 1.492 decoder-gebruiken all-time, 10 in 24u.
- **Conversie per model, land en partner:**
  - Partner (28d): Amazon 68, eBay 39, Bol.com 0 klikken.
  - Markt (all-time): NL 2.872 klikken / 202.306 views (CTR 1,42%); DE 32 / 137.705 (0,02%). Taalversie: NL 2.888 / 202.511 views; DE 16 / 137.825.
  - Paginatype (all-time): part_detail 42 klikken / 278.149 views (0,02%); model_parts 60 / 23.130 (0,26%); model 15 / 38.732 (0,04%); decoder/paspoort 2.787 / 1.817 (153,38% — meerdere klikken per sessie).
  - Modellen met meeste klikken (all-time attributie): BR 500 146, 044 138, 017 138, 009 136, 024 128, TS 410 119, MS 231 99, 034 83, BG 56 75, BT 120 71. Deze modelattributie is gebaseerd op klik-events met modelcontext; views/CTR per model zijn door de bestaande monitor als onbetrouwbaar (o.a. 0 views) gemarkeerd en niet als conversieratio gebruikt.
- **Gebruik interactieve onderdelenzoeker (GA4 30 dec–1 jan):** `parts_visual_type_click` 9 events / 1 sessie (desktop); `parts_diagram_open` 13 / 3; `parts_diagram_position_click` 9 / 2; `part_detail_view` 2 / 1.

### Koopbare inventaris (productie 17:33Z)

- Let op: snapshot van 17:33Z, vóór de latere Bol-merges #606/#607 (Bol.com ACTIVE liep daarna op van 45 naar 51 en 57).
- 9.138 unieke onderdelen / 25.082 ACTIVE aanbiedingen.
- NL 7.801 / DE 6.089 / beide 4.752 / NL-only 3.049 / DE-only 1.337.
- Amazon 8.380 ACTIVE aanbiedingen (NL 8.039, DE 4.498; deels overlappend), eBay 16.657 (NL 13.755, DE 6.137), Bol.com 45 (NL-only).
- GSC-prioriteitsdekking (20 modellen): 20/20 pagina, 20/20 onderdelen, 20/20 koopoptie.

## 6. Release en productievalidatie

- **Branch en PR:** `freebuff/ux2-conversion-catalog`, PR **#608** (squash-merge `dbbeb96f653227f8d3b6f540d31315cf60d4faf5`). Tussentijds schoon gemerged met `main` (`211e7838` Bol Phase 5 en `35fa42ed` Bol parallelle acquisitie #607); geen conflicten, geen Codex Review, geen wijzigingen aan bestaande registers/queues. eBays API is niet gebruikt.
- **CI:** eerste run faalde op `node-contract-shard (6/6)` in `tests/phase54a_h_amazon_link_integrity.test.js` (disclaimer-zin begon met kleine letter door nieuwe zoek-only intro). Fix `e70b0ef1` behield de bestaande zin `Beschikbaarheid en exacte productmatch zijn niet vooraf bevestigd`; daarna finale run `53179686803` **10/10 groen** (`quality-gate`, 6× `node-contract-shard`, `node-contract-tests`, `trust-audit`, `browser-e2e`). Lokaal na fix: `phase54a`, `phase56b` (Test 8–10), `bol_affiliate_integration` en `ux2_conversion_catalog` (9/9) groen; `npm run test:gate` groen.
- **Productie:** `/api/version` commit `dbbeb96f`, branch `main`, environment `production`, database connected/persistent, schema 4; eerste live waarneming `2027-01-01T18:38:49.763Z`, hercontrole `2027-01-01T18:43:30.267Z` (zelfde commit).
- **Visuele productievalidatie (cloudbrowser Playwright, desktop 1366 + mobiel 390):** 16 paginabezoeken, **0 page errors**, **0 horizontale overflow**, **0 affiliate-links geopend**, telemetrie/analytics geblokkeerd met 204. Bewijs: `output/ux2/production_validation.json` en screenshots `output/ux2/screenshots/post-ux2-*.png` (plus `pre-ux2-*.png` als voor-opname).
  - NL `/onderdeelnummer/00003503502/`: uniforme labels `Bekijk op Amazon` / `Bekijk op eBay` / `Bekijk op Bol.com`, `Bol.com-ID` en `Directe Link (Bol.com)` zichtbaar, geen legacy `Koop bij Bol`/`Bol-ID`; mobiel sticky `Bekijk koopopties (17)` + `Modellen`; 64 model→diagramlinks; desktop 1366 en mobiel 390 zonder overflow.
  - NL `/kettingzagen/ms-192/onderdelen/?variant=c_e`: vinder toont 13 relevante typen voor deze benzine-uitvoering (15 gedefinieerd in code; batterij/oplader verborgen), na klik paneel `Bougie` met 1 onderdeel, klikbare onderdeelnaam `/onderdeelnummer/00004007011/` en 5 gekloonde kooplinks met uniforme labels; diagramviewer toont node-label `Kettingwieldeksel` en 169 gekloonde kooplinks.
  - NL `/onderdelen/?q=MS%20192%20luchtfilter`: 2 resultaten; zichtbaar `1 model: MS 192` en `Geschikt voor: MS 192`; uniforme koopknoppen.
  - DE `/de/ersatzteil/11480074101/` (zoek-only): `#kaufoptionen`, `#kompatible-modelle`, mobiel sticky `Kaufoptionen ansehen (2)`, eerlijke zoekknoppen `Teil bei Amazon suchen`/`Teil bei eBay suchen`.
  - DE `/de/ersatzteil/00003503502/` (directe aanbiedingen): `Bei Amazon ansehen` / `Bei eBay ansehen`, `#kaufoptionen`, mobiel sticky `Kaufoptionen ansehen (13)`, geen legacy Bol-labels.
  - DE `/de/kettingzagen/ms-192/ersatzteile/`: 52 kooplinks, uniforme DE-labels `Bei Amazon ansehen`/`Bei eBay ansehen` naast zoekknoppen; 5 vindertypen; geen overflow.
- **Koopbare inventaris:** de KPI-snapshot in §5 is gemeten om 17:33Z (9.138 uniek / 25.082 ACTIVE; Bol.com 45). Na die snapshot verhoogden de parallelle Bol-PR's #606 en #607 Bol.com ACTIVE naar 51 en daarna 57; de UX-2-metingen zijn daarom expliciet op de 17:33Z-snapshot gebaseerd en niet opnieuw geclaimd.
- **Afstemming:** `docs/AGENT_COORDINATION.md` UX-2-rij bijgewerkt naar MERGED & DEPLOYED; releaselog `docs/RELEASE_MERGE_PROTOCOL.md` bijgewerkt. Parallelle Bol-acquisitie #607 leverde via `output/bol/ux2_bol_handoff.json` drie UX-2-handoffpunten op (o.a. onderdeel `11271201610` met Bol-offer maar nog `noindex`-fallback zonder koopknop, en modelaanbiedingen zonder bewezen OEM-identiteit voor BR 500/550/600); deze zijn niet meer in deze release meegenomen en staan als volgende actie hieronder.

### Resterende knelpunten en volgende acties

1. **Live GSC-toegang:** credentials (`GSC_SERVICE_ACCOUNT_JSON` of OAuth) ontbreken; vraag eigensverantwoordelijke om toegang, dan kan het audit- en handoffscript zonder codewijziging op actuele data draaien.
2. **Officiële diagramrechten:** ownerbeslissing/outreach naar STIHL (`info@stihl.de`/`kundenservice@stihl.de`), Awin STIHL DE (`stihl@xpose360.de`) en LeadVenture/ARI; zonder toestemming blijven eigen technische illustraties de bovengrens.
3. **100 nieuwe Clarity-sessies:** nog niet gehaald (maximaal 9 GA4-sessies op 1 januari); blijf concrete dead clicks/quickbacks monitoren en vraag bij volgende analyse een element-heatmap/selector-export voor homepage, startgids en paspoort.
4. **Koopoptie- en affiliate-instrumentatie:** `buy_options_view` is in GA4 niet waargenomen en niet als teller in de monitoraggregatie opgenomen; voeg een geaggregeerde teller toe en blijf first-party klikken scheiden van bevestigde verkopen (`confirmed_commissions` blijft `UNKNOWN_NO_REPORT`).
5. **Acquisitie:** werk de 15 onderdeel-, 11 model- en 3 zoektargets uit `output/ux2/gsc_acquisition_handoff.json` af via bestaande Two-Gate/ACTIVE-flow; geen eBay API-quotum verbruikt in UX-2.
6. **Parallelle Bol-handoff (#607):** behandel de 3 punten uit `output/bol/ux2_bol_handoff.json` in een follow-up: (A) geef `11271201610` met actieve Bol-offer een zichtbare kooproute zonder de indexatieregels te doorbreken; (B) plaats modelaanbiedingen zonder bewezen OEM-identiteit (`BR 500/550/600` en punt C) op de betreffende NL-modelpagina's zonder verzonnen OEM-koppeling.
7. **Klein UI-detail:** vinderpaneel toont bij één treffer `1 onderdelen` in plaats van `1 onderdeel`; meenemen in een volgende UI-pass.
