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
