# Reinigings- en onderhoudsproducten — intake en implementatie

Datum: 2026-12-24. Eigenaaropdracht: de drie producten uit de YouTube-beschrijving ook
op STIHLDecoder.nl aanbieden. Startbasis: `9498d63ee4ead5d682e92f0c847983691b30bdbd`.

## Productbewijs en veilige publicatie

| Artikel | Fabrikantbewijs (gecontroleerd 2026-12-24) | Status op de site |
|---|---|---|
| 07825168607 — Care & Clean Kit MS Plus | [STIHL NL](https://www.stihl.nl/nl/ap/care-clean-kit-ms-plus-164164), [STIHL DE](https://www.stihl.de/de/ap/care-clean-kit-ms-plus-164164) | Productinfo; geen canoniek onderdeel. |
| 07825168004 — VarioClean Eco 500 ml | [STIHL NL](https://www.stihl.nl/nl/ap/varioclean-eco-speciaal-reinigingsmiddel-164070), [STIHL DE](https://www.stihl.de/de/ap/varioclean-eco-164070?aID=07825168004) | Productinfo; geen canoniek onderdeel. |
| 00008819400 — reguliere VarioClean 500 ml | [STIHL IE](https://www.stihl.ie/en/ap/varioclean-1065), bestaand canoniek artikel | Bestaande kooproute via de centrale resolver; geen Eco-equivalentie aangenomen. |

De aanvullende productinformatie wordt in één NL/DE-component op kettingzaagmodelpagina's
getoond. Geen model-/filterfitment bedacht: HD2-reiniging geldt alleen bij een aanwezig
HD2-filter. HT/GTA/bosmaaiers zijn uitgesloten. Geen nieuwe SEO-pagina's, geen nieuwe
canonical parts, geen nieuwe fitments en geen wijziging aan actieve registers, caps,
kill-switches, Two-Gate, campagne-ID, tags of koopknopvolgorde. Alleen bestaande
directe offers komen door de centrale resolver; zoekfallbacks worden niet vertoond
in dit blok.

## Overdracht aan bestaande affiliate-agent: NEEDS_EVIDENCE

Herbruikbare kandidaten uit de eerder gecontroleerde productpagina's (2026-12-24).
De huidige webzoekopener kon de marketplacepagina's niet opnieuw openen; geen
nieuwe gedateerde marketplace-capture of Browse API-delivery fact verzonnen.
Dit is intakebewijs, geen ACTIVE-register of alternatieve matching-engine.

| MPN | Marketplace | Listing / ASIN | Eerder waargenomen GTIN / levering | Vervolg |
|---|---|---|---|---|
| 07825168607 | EBAY_DE | [356730871118](https://www.ebay.de/itm/356730871118) | 795711873936; DE ja, NL nee (webwaarneming, geen API-verificatie) | Canonieke accessoiretoelating door eigenaar, exacte kit verifiëren, DE-leveringsbewijs; zoek afzonderlijk NL |
| 07825168004 | EBAY_NL | [306839310286](https://www.ebay.nl/itm/306839310286) | 795711708108; NL/DE ja (webwaarneming, geen API-verificatie) | Canonieke accessoiretoelating, afzonderlijke levering NL/DE en bestaande enginebeoordeling |
| 00008819400 | amazon.nl | [B00PCDHH1A](https://www.amazon.nl/dp/B00PCDHH1A) | GTIN 795711132170 van bestaand eBay-register, niet als ASIN-bewijs hergebruiken zonder ASIN-capture | Route A/B, datum, merk/MPN/product en NL-levering, eigenaarrelease |
| 00008819400 | amazon.de | [B00PCDHH1A](https://www.amazon.de/dp/B00PCDHH1A) | GTIN zoals hierboven; DE-levering afzonderlijk te bewijzen | Route A/B en DE-levering, eigenaarrelease |

GS1-checkdigitvalidatie slaagde op alle drie genoemde GTIN-12's; HistoricalMismatches
gaf geen geregistreerde matchconflicten. Dat bewijst geen marketplace-identiteit.
Twee eerdere NL-kitkandidaten met een afwijkende EAN blijven NEEDS_EVIDENCE; niet
publiceren als Eco/kit en niet opnieuw een onjuist onderdeel toewijzen. Bestaande
18.480-catalogusinvariant maakt toevoeging van twee nieuwe onderhoudsartikelen aan
het productieaanbod onmogelijk zonder expliciete catalogustoelating. Geen
quotumcalls gedaan. De bestaande Amazon automatische productieactivatie blijft uit.

Kennisbank: resolveKnowledgeBank geeft ACCESS_UNAVAILABLE op niet-gemounte
Windows-locatie; het private `gel2701/stihl-knowledge-bank-derived` is via de
GitHub-connector zichtbaar (manifest en afgeleide evidence-index), maar geen
runnercheckout met gevalideerde manifest-hashes aanwezig. Geen ontbrekende
archieven verondersteld; officiële fabrikantpagina's zijn de documentaire bron.

## Baseline en lokale QA

Live `/api/version` 9498d63e, snapshot 2026-12-24T20:26:23.325Z:
18.877 ACTIVE, 8.426 unieke koopbare onderdelen; 00008819400 reeds gedekt
door eBay.de voor NL en DE, dus geen eerste kooplink. NL/DE onderdeeldetail
HTTP 200; NL HTML bevat bestaande geattribueerde eBay-ankers.
Lokaal: test:gate 7/7 plus consistency, de_international_parity 8/8,
cleaning_maintenance_products 5/5, syntax/diff-check groen.
Read-only SSR met de bestaande repositorycache en offline testconfiguratie:
MS 260/MS 391 NL en DE ieder drie producten en één bestaande directe eBay-route;
FS 38, HT 56, GTA 26 NL/DE nul productkaarten. Geen affiliatebestemming geopend.
Lokale Playwright-browser kan niet starten omdat de chromium-binary ontbreekt;
gerichte E2E-spec toegevoegd voor CI. Geen lokale browser-QA-success claim.

Eerste CI-run 51662075721: browser-e2e 109/109 groen (inclusief vier nieuwe
productkaartcontroles, desktop/mobiel NL/DE), trust-audit en quality-gate groen.
Shard 6 meldde een ongecontroleerde letterlijke Amazon-/dp/-URL in de nieuwe
unit-testfixture. Die input is vervangen door een synthetische, niet bestaande URL;
de bestaande veiligheidsscan is ongewijzigd. De vijf eigen tests en de exacte
statische scan uit Phase56B Test 11 opnieuw lokaal groen. De gehele Phase56B-suite
kan lokaal niet starten vanwege ontbrekende better-sqlite3; hercontrole in CI.
