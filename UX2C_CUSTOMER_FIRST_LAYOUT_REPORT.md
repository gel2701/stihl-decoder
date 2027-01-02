# UX-2C — Customer-first page layout

**Datum:** 2027-01-02
**PR:** #620 — `UX-2C customer-first page layout`
**Branch:** `freebuff/ux2c-customer-first-layout`
**Head vóór merge:** `684055a630fda1df18b0079abbc92a1d6521c1fa`
**CI:** run `53227049553` — 10/10 groen (`quality-gate`, 6× `node-contract-shard`, `node-contract-tests`, `browser-e2e`, `trust-audit`)
**Squash op `main`:** `ce68800e33eef2b0b769cd545687712ed96a6439`
**Productie:** live `2027-01-02T01:14:26.464Z`; `/api/version` commit `ce68800e`, environment `production`, database connected/persistent, schema 4.
**Behoud:** 18.480 canonieke onderdelen, 181.394 fitments, indexatie-baseline 843/1.024, ACTIVE-aanbiedingen, Two-Gate, tags `srihldecoder2-21` / `srihldecode00-21`, Bol `s=1573864` / `f=TXL`, telemetrie en SEO. Affiliate-engine en matchingregels ongewijzigd.
**Geen extra eBay API-verbruik. Geen Codex Review. Geen affiliatelinks geopend.**

## Wat is gebouwd

### 1. Machine → onderdeel zoeken → kopen

Op de NL- en DE-machinepagina's staan de onderdelenzoeker en de interactieve onderdeelvinder nu vóór de uitgelichte commerciële aanbiedingen.

- NL MS 260 modelpagina (desktop 1366): zoekblok top 477 px → onderdeelvinder 665 px → uitgelichte koopbare onderdelen 1476 px → eerste affiliatelink 1680 px.
- NL MS 260 modelpagina (mobiel 390): 788 → 1207 → 2405 → 2718 px.
- DE MS 260 modelpagina (desktop): 410 → 563 → 1210 → 1391 px.
- DE MS 260 modelpagina (mobiel): 535 → 892 → 1884 → 2117 px.
- `PartsVisualFinder` ondersteunt op modelpagina's een kooplink per onderdeel (`Bekijk onderdeel en koopopties →` / `Teil und Kaufoptionen ansehen →`) naar de bestaande koopcomponent op de onderdelencatalogus.
- Servicekits blijven via hun eigen sectie/CTA bereikbaar en worden niet als los onderdeeltype in de pictogrammenvinder opgenomen.

### 2. Geen lege ruimtes bij openen koopopties; kaartuitlijning en volle breedte

- De NL-modelonderdelen behouden hun semantische `<table>` (contract `phase52c`), maar rijen worden via een kaart-grid getoond: `"pos num desc qty" "buy buy buy buy"` op desktop en drie regels op mobiel.
- Positie, nummer, omschrijving en aantal staan bovenaan uitgelijnd (`align-items: start`); gemeten top op desktop: pos/num/desc/qty = 386 px; mobiel: pos/num/qty = 706 px en desc = 734 px.
- De koopcel en de compacte koopcomponent zijn `w-full`; het uitklappaneel beslaat de volle kaartbreedte:
  - desktop: kaart 950 px, koopcel/root/paneel 920 px, paneel 422 px hoog voor 6 aanbiedingen;
  - mobiel: kaart 308 px, koopcel/root/paneel 278 px, paneel 422 px hoog.
- `prepareCompactBuyOptions` en de renderer gebruiken dezelfde consolidering, ontdubbeling en rangschikking; `countCompactBuyOptions(multiOffer, { locale })` levert exact de telling die de compacte component toont.
- De onderhouds-highlight en de catalogusrij gebruiken dezelfde telling. Op productie voor MS 260 / `00004007000`: onderhoudsselectie `Koopopties (6) ↓`, catalogusrij `Bekijk koopopties (6)`, 0 mismatches over alle onderhoudssprongen.

### 3. Verklaring 16 versus 6 (marktfiltering en deduplicatie)

De eerdere onderhoudsselectie telde ruwe `multiOffer.direct_offers.length` (16), terwijl de compacte koopcomponent consolideerde en ontdubbelde (6). De verschillen komen uit:

1. **Marktfiltering:** `getPartAffiliateOffers` (NL) en `resolveGermanOffers` (DE) filteren aanbiedingen op de doellandmarkt. Aanbiedingen voor een andere markt tellen niet mee; zoeklinks (search-only fallbacks) zijn geen koopopties en tellen niet als directe aanbieding.
2. **Consolidering:** `consolidateOffersForDisplay` houdt per aanbieder/marktplaats/OEM-status/verpakkingseenheid één primaire aanbieding en bewaakt distincte alternatieven.
3. **Ontdubbeling:** de compacte laag dedupliceert op `provider|marketplace|listingId` (of genormaliseerde URL zonder trackingparameters), zodat identieke kopieën niet dubbel worden geteld.
4. **Telling:** de onderhoudsselectie gebruikt nu dezelfde `countCompactBuyOptions(..., { locale: 'nl-NL' })` als de koopcomponent; de catalogusrij gebruikt dezelfde voorbereiding. De zichtbare toelichting `data-offer-count-note` legt marktfiltering en ontdubbeling aan de bezoeker uit.

Na de fix is de productie-telling voor `00004007000` op beide plekken 6 (NL). DE toont op de onderdeelpagina `Kaufoptionen ansehen (2)` op beide plekken (DE-marktfiltering).

### 4. Engelse onderdelengroepen vertaald naar NL/DE

- Nieuwe centrale vertaler `src/parts/PartSectionLabels.js` met `localizePartSectionName(sectionName, locale, fallback)` voor 126 sectienamen uit fitments/verrijking; model- en carburateurcodes blijven behouden.
- Toegepast op alle zichtbare sectiegroepen in NL/DE: modelonderdelen, onderdelenzoeker, diagramviewer, onderdeeldetail, directe onderdelen, Duitse onderdelenzoeker en modelpagina's.
- Ruwe sectienamen blijven voor tracking; alleen `Unresolved Diagram Section`/`general_unresolved` vallen terug op een veilige gelokaliseerde naam (`Algemene onderdelen` / `Allgemeine Ersatzteile`).
- Productie NL MS 260-secties: Modelonderdelen, Carburateur WT-426, Carburateur WT-427 -WT-581 -WT-590, Oliepomp, Carter, Demper, Luchtfilter - Gasbediening, Tankbehuizing, Kettingrem, AV-systeem - Handgreep, Algemene onderdelen — 0 onvertaalde groepen.
- Productie DE MS 260-secties: Modell-Teileübersicht, Vergaser WT-426, Vergaser WT-427 -WT-581 -WT-590, Ölpumpe, Kurbelgehäuse, Schalldämpfer, Luftfilter - Gassteuerung, Tankgehäuse, Kettenbremse, AV-System - Griffbügel, Allgemeine Ersatzteile — 0 onvertaalde groepen.
- NL/DE onderdelenzoeker (`/onderdelen/?q=MS 260` en `/de/ersatzteile/?q=MS 260`) en homepage: 0 onvertaalde zichtbare labels.

### 5. GSC naar beheer; broninformatie compact uitklapbaar

- Het publieke GSC-zoekintentieblok is uit `ModelPageTemplate` verwijderd; op productie NL/DE modelpagina's zijn 0 `data-search-intent-block`-elementen en is geen GSC-tekst zichtbaar.
- Nieuwe beheerweergave `renderAdminGscSearchIntentSectionHtml` in `ModelSearchIntentBlock.js`, geïntegreerd in het beschermde kwaliteitsdashboard `InternalQualityDashboardTemplate` (`/intern/kwaliteit`) met totalen 318 zoekopdrachten / 1.090 zichtbare vertoningen / 14 klikken en groepering per model.
- `/intern/kwaliteit` geeft op productie HTTP 401 zonder inloggegevens; de beheer-sectie wordt bewezen door `tests/ux2c_customer_first_layout.test.js` en `tests/phase6_catalog_coverage_quality.test.js` (groen in CI).
- Publieke broninformatie: `#bron-status` is een dicht `<details>`-blok; kennisblok-detailrijen en links zitten in `<details data-knowledge-details>`; DE `data-de-model-evidence` is een dicht `<details>`-blok. Antwoord, FAQ, kennisrijen, links en JSON-LD (waaronder `FAQPage`) blijven in de DOM. Op productie: `bron-status` = DETAILS/open false, kennis-details 1/open 0, FAQ JSON-LD aanwezig.

### 6. Behoud van matching, tracking, aanbiedingen en pariteit

- `MarketplaceButtons.js` blijft de enige koopcomponent; alle distincte ACTIVE-aanbiedingen blijven met originele affiliate-URL, tracking-ID's en data-attributen in de DOM.
- `hasVerifiedOffer` voor Parts Watch gebruikt de directe compacte rangschikking, zodat onderdelen met alleen zoeklinks de lokale volgknop blijven tonen.
- Affiliate-engine, matchingregels, Two-Gate, tags (`srihldecoder2-21`, `srihldecode00-21`), Bol-parameters (`s=1573864`, `f=TXL`) en telemetrie zijn niet gewijzigd.
- NL/DE-pariteit behouden voor volgorde, finder, vertalingen, compacte tellingen en inklapbare broninformatie.

## Validatie lokaal en CI

- Nieuwe suite `tests/ux2c_customer_first_layout.test.js` (8 tests): centrale telling/gelijk aan renderer, MS 260 onderhoud/rij-tellingen en uitleg, NL/DE volgorde zoeken+finder vóór uitgelichte aanbiedingen, volle-breedte kaart/koopcel, NL/DE sectievertalingen, afwezigheid publieke GSC en aanwezigheid beheer-GSC, compacte bron-details.
- Toegevoegd aan `tests/run_current_production_tests.js`; `npm run test:gate` groen.
- Gerichte suites groen: `ux2c_customer_first_layout`, `ux2a_compact_commerce`, `multi_marketplace_buttons`, `offer_cta_copy`, `phase118_amazon_buy_options`, `phase104_geo_knowledge`, `phase104b_gsc_activation`, `phase52c_parts_production_integration`, `phase6_catalog_coverage_quality`, `ux1b_visual_parts`, `ux1_commercial_conversion`, `de3_german_launch_readiness`, `de4_german_production_launch`, `de18_german_conversion`, `de_international_parity`, `decoder.test.js`, `wave10j_queues_simulated.test.js`.
- Eerste CI-run faalde op `browser-e2e` (Parts Watch-knop ontbrak op rijen met alleen zoeklinks): opgelost door `hasVerifiedOffer` op directe compacte aanbiedingen te baseren; daarna groen.
- Tweede CI-run faalde op contract-shard 3 (`tests/decoder.test.js` verwacht geen `NGK CMR6H` op de MS 261-modelpagina): servicekit-bundels uit de generieke onderdeelvinder op de modelpagina uitgesloten; daarna 10/10 groen in run `53227049553`.
- `wave10j_queues_simulated` faalde eenmalig in de eerste shard-uitkomst maar was lokaal groen (61,9 s) en groen in de definitieve CI-run.

## Productievalidatie desktop en mobiel

Methode: cloudbrowser Playwright op `https://www.stihldecoder.nl`; analytics/telemetry/affiliate-click-routes geblokkeerd met 204; geen affiliatelinks aangeklikt; geen eBay API-calls. Volledige data: `output/ux2c/after/production_validation.json`.

- **NL MS 260 model** desktop 1366 en mobiel 390: HTTP 200, 0 page errors, 0 horizontale overflow; volgorde zoekblok → finder → uitgelichte aanbiedingen → eerste affiliatelink; 30 zichtbare compacte koopcomponenten; 0 publieke GSC-blokken; `#bron-status` dicht; kennis-details dicht; FAQPage JSON-LD aanwezig.
- **NL MS 260 onderdelen** desktop 1366 en mobiel 390: 0 page errors, 0 overflow; kaart-grid; top-uitlijning; koopcel/root/paneel 920 px desktop en 278 px mobiel; `00004007000` toont 6 in onderhoudsselectie en catalogus; paneel volledig over de kaartbreedte; 0 mismatches; 0 onvertaalde secties.
- **NL onderdeel `00004007000`** desktop 1366 en mobiel 390: 0 errors/overflow; sticky en quick-buy beide `Bekijk koopopties (6)`; FAQ aanwezig; 0 GSC-blokken.
- **DE MS 260 model** desktop 1366 en mobiel 390: 0 errors/overflow; zoekblok → finder → `data-de-model-buyable` → eerste affiliatelink; `data-de-model-evidence` dicht; FAQPage aanwezig; 0 GSC-blokken; 24 zichtbare compacte componenten.
- **DE MS 260 onderdelen** desktop 1366: 0 errors/overflow; alle 11 sectiegroepen vertaald; 0 Engelstalige resten.
- **DE onderdeel `00004007000`** desktop 1366 en mobiel 390: 0 errors/overflow; beide zichtbare koopopties `Kaufoptionen ansehen (2)`.
- **NL/DE onderdelenzoeker** `?q=MS 260` desktop+mobiel en **homepage** desktop+mobiel: 0 page errors, 0 overflow, 0 publieke GSC-blokken, 0 onvertaalde labels.
- **Bestaande productiecontroles:** `de4_production_verification.mjs` 62/62 geslaagd (exit 0), sitemap DE 3812 locs/0 duplicaten; `de3_launch_readiness.mjs` met `DE_INDEX_APPROVED=true` exit 2 met alleen de bestaande waarschuwing `evidence.de_refresh_runway` (eerste bewijs verloopt 2027-01-04).
- **Behoud:** 18.480 canonieke onderdelen, 181.394 fitments, indexatie-invarianten 843/1024 en ACTIVE-aanbiedingen ongewijzigd; `buyable`- en affiliate-tellingen niet aangepast; 0 affiliatelinks geopend.

## Bewijs

- `output/ux2c/after/production_validation.json` — browsermetingen, tellingen, orderposities, paneelmaten en controle-uitkomsten.
- `output/ux2c/after/api_version.json` — live `/api/version` (commit `ce68800e`, deploy `2027-01-02T01:14:26.464Z`).
- `output/ux2c/after/de4_production_verification.json` — 62/62 controles.
- `output/ux2c/after/de3_launch_readiness.json` — alleen bestaande runway-waarschuwing.
- `output/ux2c/screenshots/` — NL/DE desktop en mobiel: machinepagina's (zoeken/finder en uitgelichte aanbiedingen), onderdelenpagina's (maintenance-highlight, open kaart/kooppaneel), onderdeelpagina's en zoekresultaten.
- `tests/ux2c_customer_first_layout.test.js`; registratie in `docs/AGENT_COORDINATION.md` en releaselog in `docs/RELEASE_MERGE_PROTOCOL.md`.
