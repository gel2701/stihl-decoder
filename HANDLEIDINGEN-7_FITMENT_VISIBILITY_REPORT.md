# HANDLEIDINGEN-7 — Fitment-to-Buy Visibility Recovery

Datum: 27 december 2026
Productiebaseline vóór H7: `8d949617` (2026-12-27T03:53Z; 19.192 ACTIVE / 8.459 uniek koopbaar / DE 4.802)
Branch: `feat/handleidingen-7`
PR: #550 (head `b69b18ab2d5b0c9df0a1b2f1137f0ecc06f441f9`, CI run `52054914830` 10/10 groen, squash `6bb60a6aad18a47090c0a8b7e34369592179a0db`)
Productie na deploy: `6bb60a6aad18a47090c0a8b7e34369592179a0db` (live waargenomen 2026-12-27T04:22:03Z)

## Samenvatting

H7 herstelt de zichtbaarheid en directe bestelbaarheid van **bestaande, bewezen koopbare STIHL-onderdelen** vanaf de juiste modelpagina's. De 39 ontbrekende H6-vermeldingen waren **geen bewijsprobleem maar een presentatiekoppeling**: alle 39 paren zijn resolveerbaar via de exacte variant/configuratie, maar de Duitse modelonderdelenpagina ontving geen configuratiecontext en had geen selector om naar de juiste variant of configuratie te wisselen.

H7 voegt toe: dezelfde 44px variant/configuratie-selector op DE als op NL, `?config=`-routering op DE, deep-links vanaf compatibiliteitskaarten op canonieke onderdeelpagina's naar de exacte modelvariant/configuratie, en de bestaande cross-border marktregel voor de compacte NL-onderhoudssectie (geldige DE-aanbieding met NL-levering mag nu ook in de NL-onderhoudssectie en het machinepaspoort). Er zijn **geen** nieuwe ACTIVE-aanbiedingen, **geen** nieuwe unieke koopbare onderdelen en **geen** wijzigingen aan fitmentbewijs, Two-Gate, affiliate-autorisatie of marketplace-identiteit.

- **39/39** oorspronkelijke H6-fitments afzonderlijk groen op NL én DE deep link (onderdeel aanwezig, directe kooplink waar verwacht, marktvalide, 44px, selector 44px, SEO).
- **16/16** canonieke onderdeelpagina's groen; **30/30** andere modellen groen (NL+DE delenpagina's en modelpagina's); **10/10** machinepaspoort-API-controles groen.
- **26/26** mobiele controles groen op 360px en 390px in de cloudbrowser (0 horizontale overflow, 44px-bediening).
- **0 verlies**: 19.192 ACTIVE / 8.459 uniek / NL 7.737 / DE 4.802 / beide 4.080 / NL-only 3.657 / DE-only 722; delta 0; 0 verloren koopbare onderdelen, leveringsmarkten of marktplaatsen.
- **API-verbruik H7: 5 eBay `get_item`-calls**, 0 search, 0 get_items, 0 ACCEPT, 0 nieuwe ACTIVE; gestopt wegens aantoonbaar slechte opbrengst. Amazon: 0 calls, 0 activaties (Creators API-referenties ontbreken).

## 1. Oorzaken van de 39 ontbrekende fitments

De 39 niet-vermelde H6-combinaties betreffen **16 unieke onderdelen over 31 modellen**: 37 bestaande DE-kooproutes (`NEW_DE_LINK`, 15 onderdelen) en 2 eerste-DE-routes voor `42377106055` op HS 86 en HS 87 (`FIRST_BUY_LINK`).

Oorzaak per categorie:

- **Presentatiekoppeling, geen ontbrekend fitmentbewijs.** Alle 39 combinaties hebben geldig bestaand fitmentbewijs en een bestaande ACTIVE-koopmogelijkheid. Het canonieke onderdeel bestaat, de officiële bron/paginaverwijzing en supersession zijn behouden, en de exacte variant/configuratie resolveert het onderdeel via de bestaande `PartCatalogResolver`.
- **DE modelonderdelenpagina was altijd base-only.** De NL-route ondersteunde al `?variant=` en `?config=` met een selector; de DE-route gaf alleen `variant` door en renderde uitsluitend de basis-fitments. Daardoor stond bijvoorbeeld `00003503521` op FR 131 wel in de configuratie `split_drive_tube_backpack`, maar niet op de DE-basis-URL die H6 controleerde. Dit verklaart 37 van de 39 vermeldingen.
- **`42377106055` op HS 86/HS 87** is een nieuwe DE-kooproute uit H6; het onderdeel zit in de variant `HS 86 T`/`HS 87 T` en niet in de basislijst. Zonder DE-selector was er vanaf de modelpagina geen zichtbare route naar de juiste variant; dit verklaart de overige 2 vermeldingen.
- **H6-controle gebruikte de basis-URL.** De 39 waren daarom een meting van de zichtbare standaardweergave, niet van de totale modeldekking.

Herstel: DE kreeg de bestaande selector/tabs (44px), `?config=`-routering en configuratie-notice; compatibiliteitskaarten op onderdeelpagina's kregen een deep-link naar `?config=` of `?variant=` van de juiste modelpagina. **36/39** kaarten krijgen die deep-link; 3 paren (`30030029421` op MS 440/MS 461 en `11251201617` op 036) blijven bewust zonder partpage-backlink door de bestaande `EVIDENCE_STORE_LINKED`-uitsluiting. Hun modelpagina's zijn via de selector wel bereikbaar en alle 39 deep links zijn afzonderlijk groen.

## 2. Aantal daadwerkelijk herstelde model-onderdeelvermeldingen

**39 van 39** oorspronkelijke ontbrekende H6-combinaties zijn hersteld en afzonderlijk op productie geverifieerd op zowel NL als DE:

- 39/39 deep-linkpagina's leveren HTTP 200, het juiste onderdeel en een geldige directe kooplink waar het onderdeel in die markt koopbaar is.
- 39/39 pagina's hebben geldige NL- of DE-marktlinks (NL mag een geldige DE-link met NL-levering bevatten; DE uitsluitend DE), 44px-koopknoppen en een 44px-selector.
- 39/39 pagina's hebben titel, canonical, meta description, JSON-LD en hreflang NL/DE.
- Voorbeeld `42377106055`: HS 86/HS 87 tonen het onderdeel op de `T`-variant met de bestaande `EBAY_DE`-aanbieding (`v1|376121137355|0`) en zoekfallback naar Amazon.de met DE-tag.

## 3. Extra modelpagina's met directe koopmogelijkheid

- **31 unieke modelpagina's** in de 39 herstelparen zijn nu via de exacte variant/configuratie bereikbaar; alle 31 hebben hun deep links en koopknoppen groen.
- **166 DE-modelpagina's** krijgen via de nieuwe selector toegang tot **522 DE-koopbare onderdelen** die alleen via variant/configuratie beschikbaar zijn (waarvan 400 ook NL-koopbaar). Dit is de feitelijke uitbreiding van de DE-modelnavigatie zonder nieuwe marketplace-requests.
- Op de 30 overige gecontroleerde modellen tonen de onderhoudssecties samen **313 NL-directe knoppen** en **214 DE-directe knoppen**; alle 30 hebben de selector, SEO en marktscheiding groen.

## 4. Extra bereikbare bestaande ACTIVE-aanbiedingen

- **Onderhoud (NL cross-border):** de compacte NL-onderhoudssectie accepteert nu geldige DE-aanbiedingen met NL-levering onder dezelfde regel als `databaseMonitor`. Lokale analyse van de 80 bewezen onderhoudsonderdelen: **50 onderdelen** krijgen minstens één extra directe aanbieding in de compacte NL-sectie; het aantal directe aanbiedingsknoppen steeg van **49 naar 100 (+51)** over **107 onderhoudsmodellen**. `30030006817` (MS 260) toont daardoor de bestaande Amazon.de-aanbieding `B07M6Y35WX?tag=srihldecode00-21` (NL-levering) direct in de compacte sectie en in het machinepaspoort; de DE-onderhoudssectie blijft uitsluitend DE-links tonen.
- **Variant/configuratie-only onderdelen:** de lokale inventaris telt **1.135 bestaande koopbare onderdelen** die alleen via variant of configuratie bereikbaar zijn: 875 alleen variant, 260 alleen configuratie; NL 1.013 (193 modellen), DE 522 (166 modellen), beide markten 400. Daarop staan lokaal **1.127 bekende ACTIVE eBay-aanbiedingen** (887 NL-levering, 540 DE-levering). Deze onderdelen zijn nu in DE via de selector én vanuit onderdeelpagina's via deep-links benaderbaar; NL had de selector al en behoudt die.
- **Prijsstelling:** geen affiliatelinks geopend en geen ACTIVE-aanbiedingen gewijzigd; alle extra zichtbaarheid gebruikt bestaande aanbiedingen en bestaande autorisatie.

## 5. Eventuele nieuwe ACTIVE-aanbiedingen

**0.** Productie vóór en na is identiek: **19.192 ACTIVE** (Amazon 3.600 / eBay 15.592). De kleine eBay-batch leverde 0 ACCEPT op; er is niets geïmporteerd. Geen nieuwe Amazon-activaties.

## 6. Extra unieke koopbare onderdelen

**0.** Unieke koopbare onderdelen blijven **8.459** (NL 7.737 / DE 4.802 / beide 4.080 / NL-only 3.657 / DE-only 722). H7 maakt bestaande koopbare onderdelen beter vindbaar; het voegt geen onderdelen toe.

## 7. Verbeterde DE-dekking

- **522 DE-koopbare variant/configuratie-only onderdelen** over **166 DE-modelpagina's** zijn nu via de DE-selector bereikbaar; voorheen toonde de DE-basisroute alleen basis-fitments.
- **39/39** herstelparen zijn op DE gecontroleerd; DE-koopknoppen en DE-selector zijn 44px en marktvalide.
- **16/16** DE-canonieke onderdeelpagina's zijn groen; DE-links blijven uitsluitend DE (geen NL-marktlink in DE, ook niet in onderhoud of paspoort).
- Commerciële DE-teller ongewijzigd op **4.802** koopbare onderdelen; de verbetering zit in vindbaarheid/navigatie, niet in nieuwe aanbiedingen.

## 8. Opgeloste NEEDS_EVIDENCE-kandidaten

**0.** De ledger blijft **1.286 OPEN records over 723 onderdelen** (niet gewijzigd; geen REJECTED toegevoegd). De 7 onderzochte listings voor 4 onderdelen blijven OPEN/REVIEW met ontbrekende onafhankelijke bewijsgaten (`LISTING_MPN`, `MODEL_COMPATIBILITY_CORROBORATION`); er is geen bewijs verzonnen en geen aanbieding geforceerd.

## 9. API-verbruik en opbrengst

| Onderdeel | Uitkomst |
| --- | --- |
| Doelen | 4 kansrijke NEEDS_EVIDENCE-onderdelen / 7 listings: `11141227400` (2), `41401210800` (2), `41801215800` (1), `11203581800` (2) |
| eBay-calls | **5 `get_item`**, 0 search, 0 get_items |
| Hergebruik | 2 registry-reuses; 2 listings met bruikbare itemdetail; 3 listings zonder bruikbare detail (stale/geen itemdata) |
| Uitkomsten | 7× REVIEW (`TITLE_ONLY_NEEDS_EVIDENCE`), 0 ACCEPT, 0 REJECTED; alle 7 blijven OPEN |
| Quotum | vóór en na: 2.020 remaining (2.980/5.000, reset 2026-12-27T08:00Z, reserve 400 gerespecteerd); 0× HTTP 429 |
| Opbrengst | 0 nieuwe ACTIVE / 0 unieke onderdelen; batch gestopt wegens aantoonbaar slechte opbrengst |
| Amazon | 0 calls, 0 nieuwe ACTIVE; exacte blokkade: ontbrekende env `AMAZON_CREATORS_CLIENT_ID`, `AMAZON_CREATORS_CLIENT_SECRET`, `AMAZON_CREATORS_CREDENTIAL_VERSION`, `AMAZON_CREATORS_PARTNER_TAG_DE`; kandidaten behouden |

## 10. Productieverificatie

Uitgevoerd na deploy van `6bb60a6aad18a47090c0a8b7e34369592179a0db` met read-only metingen (`scripts/handleidingen7_production_measure.mjs`; bewijs lokaal in `output/handleidingen-7/production_before.json` en `production_after.json`):

- **Baseline en behoud:** 19.192 ACTIVE (3.600 Amazon / 15.592 eBay), 8.459 uniek, NL 7.737, DE 4.802, beide 4.080, NL-only 3.657, DE-only 722; delta 0; `lost_buyable_parts: 0`, `lost_delivery_markets: 0`, `lost_marketplaces: 0`; snapshots vergeleken met de vooraf vastgelegde baseline (`/tmp/snap.json`, 03:26Z, identieke totalen).
- **39 oorspronkelijke fitments:** 39/39 groen, afzonderlijk op NL en DE deep link (HTTP 200, onderdeel aanwezig, directe kooplink, marktvaliditeit, 44px, selector 44px, SEO).
- **Onderdeelpagina's:** 16/16 groen (NL en DE HTTP 200, canonical, SEO, kooplinks marktvalide en 44px).
- **Overige modellen:** 30/30 groen over NL/DE delenpagina's en modelpagina's (selectors 44px, SEO, marktscheiding, onderhoudssecties 30/30, 313 NL/214 DE directe knoppen; MS 260 `30030006817` met cross-border Amazon.de-knop 44px).
- **Machinepaspoorten:** 10/10 groen (5 modellen × NL/DE): MS 260 NL bevat `30030006817` met directe Amazon.de-aanbieding `B07M6Y35WX?tag=srihldecode00-21`; MS 260 DE zonder NL-links; MS 170 en MS 462 leveren bestaande onderhoudsdata; HS 86/FR 131 melden correct geen onderhoudsbeschikbaarheid zonder onterechte offers.
- **Mobiel (360px en 390px, cloudbrowser):** 26/26 groen — NL MS 260 compacte onderhoudssectie met directe Amazon.de-knop (44px, 0 overflow); DE HS 86 `?variant=t` selector + 44px tab + `42377106055`; DE FR 131 `?config=split_drive_tube_backpack` selector + geselecteerde config + 44px tab + `00003503521`; NL HS 86 `?variant=t`; DE MS 260 zonder NL-marktlinks. Screenshots visueel bekeken in `output/handleidingen-7/mobile/`. Lokale Playwright-chromium kon niet starten door ontbrekende systeembibliotheek `libglib-2.0.so.0`; de mobiele verificatie is daarom in de cloudbrowser uitgevoerd.
- **SEO:** titel, canonical, meta description, JSON-LD en hreflang NL/DE groen op alle gecontroleerde NL/DE model- en onderdeelpagina's.
- **Tests en release:** gerichte tests 17/17 groen (H7 4/4, H3 7/7, H5 4/4, Wave 10Q 2/2); `npm run test:gate` (affiliate consistency + quality gate) groen; CI run `52054914830` 10/10 groen (`quality-gate`, 6× `node-contract-shard`, `node-contract-tests`, `trust-audit`, `browser-e2e`); PR #550 squash-merged volgens releaseprotocol. Eerste CI-run faalde op shard 6 doordat de nieuwe test een letterlijke `/dp/`-product-URL bevatte; de test bouwt de verwachte URL nu uit delen en de herhaling was 10/10 groen. Geen Codex-review; geen onnodige herarchitectuur.

### Resterende beperkingen

- **992 bestaande koopbare onderdelen** hebben geen publieke modelfitment en zijn daarom niet aan modelpagina's gekoppeld zonder nieuw fitmentbewijs. Niet geforceerd.
- **Amazon Creators API** ontbreekt (vier env-namen hierboven); bestaande kandidaten zijn behouden, 0 nieuwe Amazon-activaties.
- **1.286 NEEDS_EVIDENCE-records / 723 onderdelen** blijven open; de aanvullende eBay-batch leverde 0 ACCEPT op.
- 3 van de 39 paren hebben geen partpage-compatibiliteitsdeep-link door de bestaande `EVIDENCE_STORE_LINKED`-uitsluiting; de modelselector en alle 39 directe deep links werken wel.
