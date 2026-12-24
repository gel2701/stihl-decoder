# Onderhoud & accessoires — aparte commerciële catalogus
## Besluit
Eigenaar akkoord op 24 december 2026 met een afzonderlijke categorie voor onderhoudsproducten en accessoires en gecontroleerde Amazon- en eBay-affiliatelinks.
Aparte catalogus en kandidaatwerkvoorraad met drie producten in `data/maintenance_accessories.json` en `data/maintenance_accessory_candidates.json`. Geen nieuwe canonieke onderdelen of fitments. Het reguliere artikel wordt hergebruikt, niet gedupliceerd in de onderdelenindex.
## Publieke integratie
- NL `/onderhoud-accessoires/`, DE `/de/pflege-zubehoer/`, dezelfde centrale catalogus, zoekbaar op artikelnummer (ook spaties) en positieve meertalige producttermen.
- Hoofdnavigatie NL/DE, NL onderdelenzoeker incl. exact artikelnummer-handoff, kettingzaagmodelpagina's NL/DE.
- Noindex/follow tot expliciete SEO-toelating; bestaande sitemapcohorten en canonical part routes ongewijzigd. Geen onbewezen fitments of schema-markup voor koopaanbod.
- Bewezen bestaande aanbod via centrale marktresolver, koopknoppen, attributie, disclosure en kill-switches. Geen alternatieve affiliate-engine; NEEDS_EVIDENCE blijft productinformatie zonder directe koopknoppen.
## Bewijs en toegang
| MPN | Product | Onafhankelijk GTIN-bewijs | Status |
|---|---|---|---|
| 07825168607 | Care & Clean Kit MS Plus | 795711873936; Verde en Kraakman productpagina's (MPN, GTIN, product) | NEEDS_EVIDENCE; bestaand eBay-kandidaat, pakket moet bestaande kitregels passeren |
| 07825168004 | VarioClean Eco 500 ml | 795711708108; Simon Profi Technik (MPN, GTIN, product) | NEEDS_EVIDENCE; bestaand eBay-kandidaat, NL/DE-verzendbewijs ontbreekt |
| 00008819400 | VarioClean regulier 500 ml | Reeds canoniek met bestaande eBay-kooplink voor NL/DE | CENTRAL_REGISTRY; Amazon ASIN-kandidaten apart behouden |
Beide nieuwe productidentiteiten op STIHL NL/DE fabrikantpagina's bevestigd; aanvullende onafhankelijke bronnen per record opgeslagen, GTIN-checkdigit valid en HistoricalMismatches vrij bij de verrichte controles. Geen van deze bronnen bewijst een marketplace-ASIN of actuele verzending. Webheropening van vier eerdere listings niet beschikbaar; Amazon robots blokkeren de zoekroute. Geen fictieve datums of bevestigde levering. Alternatieve ASIN-zoekpoging leverde geen valide listing op. Werkvoorraad behoudt twee eBay- en twee Amazon-kandidaten en vier markt-zoekopdrachten per nieuw artikel, zonder publicatie. Geen automatische productieactivatie.
Kennisbank `resolveKnowledgeBank()`: ACCESS_UNAVAILABLE op niet-gemounte Windows-locatie; private afgeleide repository `gel2701/stihl-knowledge-bank-derived` is bekend, geen geverifieerde checkout. Officiële fabrikantbronnen en onafhankelijke retailerwaarnemingen gebruikt, geen ruwe archieven toegevoegd.
Lokale eBay-client preflight `ready: false`, ontbrekende API-configuratie; quotumstatus UNAVAILABLE. Wave 10I-coördinatie verbiedt bovendien extra of geforceerde live batch in dit venster van 24 december; 0 Browse-calls. Amazon-productieactivatie blijft onder bestaande eigenaarrelease en Two-Gate. De catalogustoelating is **niet** een offer-toelating; geen verandering aan catalog-grounding, compatibiliteitsbewijs, kitregels, shipping of marketplacevoorwaarden. Om niet-canonieke accessoires commercieel te activeren moet de bestaande centrale engine expliciet hun afzonderlijke identiteit toelaten met alle bestaande controles intact. Geen activering uit onbewezen webkandidaten.
## QA
Gerichte lokale tests 8/8 (waaronder exact SKU en querypariteit, geen zoekresultaat voor verkeerde SKU, XSS-escaping, geen directe aanbiedingen voor onbewezen artikelnummers), gate 7/7 en consistentie, DE-pariteit 8/8. Playwright gerichte tests toegevoegd voor beide catalogusroutes; lokale browser niet beschikbaar zonder installatie, CI voert browsercontrole uit. Geen mutatie van canonical parts/fitments/affiliate-registers (18.480 / 181.394).

## Eerste CI en aanvullende waarneming
PR #499, eerste head `8ea124b2e15239e1797ffefa63055e3b6b93c7bf`, run `51680868622`: 10/10 groen, inclusief browser-E2E. NL en DE SSR met lokale repositorycache/dummy testconfig elk 3 kaarten en precies 1 bestaande eBay-link voor 00008819400 met EPN 5339245312; geen destinations geopend.
Amazon-kandidaat B00PCDHH1A: een prijsvergelijker noemt MPN 07825168001/GTIN 0795711132170 bij een titel met 00008819400. MDP-Mechanik vermeldt expliciet 0782 516 8001 als vervanging voor 0000 881 9400 en STIHL NL/DE bevestigt 07825168001 als actuele 500 ml variant. Bronnen zijn toegevoegd aan beide Amazon-werkvoorraadrecords; geen bestaande canonical supersessie of ASIN-identiteitsbewijs aangenomen. Nog NEEDS_EVIDENCE vanwege gecontroleerde listingcapture, centrale vervangingsbeoordeling en per-land shipping/activatie.
Baseline productie read-only: 18.877 ACTIVE (3.600 Amazon, 15.277 eBay), 8.426 unieke koopbare onderdelen (NL 7.731, DE 4.517). Docs-PR #498 gemerged als 0483b677; bijgewerkte PR #499 wacht op CI.

## Productieverificatie
- PR #499 definitieve head `1f01889df153e445220ebf25ac5d93b75a4f18f8`, CI-run `51681861397`: 10/10 groen, incl. browser-E2E. Squash `cd1ac8253c10ca74c68f990e537ad5265d155f26`.
- Render-deploy `dep-dcmq7fs9v7es73bj9l80` live 2026-12-24T23:00:55.613246Z; /api/version bevestigde exacte commit, production, database connected.
- 6 HTTP-routechecks (beide catalogi, exact SKU-filter NL/DE, MS 260 NL/DE) en 3 navigatiechecks (beide homepages en exacte SKU-handoff vanuit onderdelenzoeker) geslaagd. Alleen regulier VarioClean heeft bestaande centrale eBay-link met EPN 5339245312; nieuwe SKU's geen ongeverifieerde kooplinks.
- Productiebaseline exact behouden: 18.877 ACTIVE (3.600 Amazon, 15.277 eBay), 8.426 unieke koopbare onderdelen, NL 7.731, DE 4.517. Exact dezelfde 8.426 onderdeelnummers en delivery-market records. 0 nieuwe ACTIVE, 0 nieuwe unieke koopbare onderdelen, 0 Browse-calls; de twee nieuwe productidentiteiten en vier listingkandidaten plus acht markt-zoekopdrachten blijven in de werkvoorraad.
- Brede live DE4 vóór release 62/62; na release 61/62. Enige misser: DE sitemap-latency 4.633 ms (limiet 4.000 ms), HTTP 200, valide 3.399 URL's zonder duplicaten/lekkage, correcte cacheheaders. Hermetingen 4.187, 3.939 en Googlebot 4.349 ms: performance-aandachtspunt blijft. DE3 pre-existing runway-waarschuwing (eerste expiry 4 januari 2027, geen verlopen bewijs). Geen ongefundeerde nieuwe activering.
- Live release-resultaat voorts geregistreerd in PR-comment 8048955912.
