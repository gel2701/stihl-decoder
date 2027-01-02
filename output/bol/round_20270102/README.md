# Bol-acquisitie van 2 januari 2027

De release voegt 98 actieve NL-aanbiedingen toe aan 129 bestaande records. Alle 98 hebben een eigen Bol-ID. De 129 bestaande records vertegenwoordigen 127 unieke Bol-ID’s. De twee bestaande dubbele plaatsingen blijven intact.

| Meting tegen de productie van 00:53:43 UTC op 64984f96 | Aantal |
| --- | ---: |
| Nieuwe modelaanbiedingen zonder OEM-identiteit | 58 |
| Nieuwe aanbiedingen op exact onderdeelnummer | 40 |
| Verschillende onderdeelnummers | 39 |
| Daarvan al wereldwijd én in Nederland koopbaar | 38 |
| Daarvan al bij Bol | 6 |
| Eerste Bol-aanbieder bij bestaande koopdekking | 32 |
| Eerste wereldwijde koopmogelijkheid en tevens eerste NL-mogelijkheid | 1 |

De eerste koopmogelijkheid betreft de [MS 880-pakkingset 1124 007 1051](https://www.bol.com/nl/nl/p/pakkingset-passend-op-stihl-ms880/9300000245547553/). Dit is de vergelijking van het register met de nulmeting. Controleer de nettowijziging na deploy. Om 01:19:22 UTC op ce68800e waren de productietotalen nog 9.177 wereldwijd, 7.804 NL, 6.176 DE en 129 Bol-records.

## Bewijs en herhaling

Vijf bestanden `batch_01.json` tot en met `batch_05.json` bevatten 500 unieke onderzochte doelen, inclusief de gebruikte zoekterm en een verwijzing naar de resultaten van de zoekgroep. Elk zoekverzoek bundelde vier specifieke termen. De 40 nummers komen uit het niet afgewerkte deel van het eerdere plan. De overige 460 doelen combineren een model en een producttype. De resultaten zijn beperkt tot de teruggegeven pagina’s. Een ontbrekende treffer bewijst geen onbeschikbaarheid. De aanvullende zoekacties staan in `discovery.json`. Voor eerder onderzochte GSC-doelen zochten we nieuwe uitvoeringen en actuele Nederlandse verkoopinformatie. Geen nieuwe GSC-audit.

| Batch | Doelen | Unieke ID’s uit groepsresultaten | Doelen met mogelijke tekstmatch | Doelen met nieuw aanbod van het gevraagde type |
| --- | ---: | ---: | ---: | ---: |
| 1 | 100 | 95 | 61 | 14 |
| 2 | 100 | 114 | 76 | 28 |
| 3 | 100 | 85 | 45 | 12 |
| 4 | 100 | 78 | 45 | 16 |
| 5 | 100 | 79 | 41 | 14 |

De vijf groepen bevatten samen 367 verschillende product-ID’s. Met bredere zoekopdrachten, de uitgestelde producten en 19 Nederlandse winkelpagina’s bevat `candidates.jsonl` 854 unieke ruwe treffers, inclusief nevenresultaten. Daarvan zijn 48 al actief, 98 nieuw actief, 702 onbeslist, 4 aantoonbaar tegenstrijdig en 2 niet leverbaar. 307 ID’s hadden een mogelijke tekstmatch in de vijf deelbatches. Mogelijke tekstmatches zijn een voorselectie op type en model of nummer. 48 van de 98 nieuwe aanbiedingen sluiten rechtstreeks aan op een of meer van de 500 doelen. De overige 50 komen uit aanvullend aanbod op dezelfde en verwante pagina’s en de eerdere overdracht. Tel modelverkeer en gedeelde producten niet per doel op.

De kolom `groups` in het kandidatenbestand verwijst naar de webzoekgroepen. De oudere zoeksignalen zijn geen actueel leverbewijs. Na een geweigerd geautomatiseerd paginaverzoek (403) is die route gestopt. De Nederlandse winkel toonde op 19 zichtbare resultatenlijsten 308 unieke artikelen. De verkoopinformatie in `verified_inputs.json` hoort bij de eigen kaart, met herleidbare bron, tijd, verkoper en winkelwagenknop of de productspecifieke link ‘Bekijk en bestel’. Geen affiliatekliks, eBay-API, postcodeproef of aannames over DE. Bol geldt alleen voor NL. De hergebruikte omschrijvingen verwijzen naar de historische vastlegging in commit 917bab97 van #616. De verkoopinformatie is opnieuw waargenomen. Geen prijs overgenomen. Controleer voor zaagkettingen en bladen ook de maatvoering op de productkaart.

## Overdracht en verificatie

Alle 14 uitgestelde modelaanbiedingen zijn opnieuw beoordeeld en geactiveerd. [Service Kit 11](https://www.bol.com/nl/nl/p/stihl-service-kit-11-voor-kettingzaag-ms-261-ms-362-1140-007-4101/9300000230289971/) was om 01:08:11 UTC niet leverbaar. Andere koopknoppen hoorden bij aanbevelingen. De decoderassertie blijft intact.

De historische UX-2-export van 2–29 november 2026 geeft vier afzonderlijke modelprioriteiten. MS 200 heeft 11 nieuwe modelproducten en 5 producten op nummer, MS 880 heeft 1 en 9, BR 800 heeft 0 en 1, MSA 120 heeft geen toevoeging. Geen van de 15 directe GSC-onderdeelnummers heeft een nieuwe exacte koppeling. De titel van een modelproduct bewijst geen onderdeelidentiteit. Plaatsingen en aandachtspunten staan in `../ux2_bol_handoff.json` onder `round_20270102`. De samengestelde naam MS 200 / 020 T en twee al bestaande inactieve records op een eventueel persistent volume vragen na deploy extra controle.

De [eBay-release #605](https://github.com/gel2701/stihl-decoder/pull/605) verklaart de eerdere stijging van 9.141 naar 9.177. Tussen `../scaleup_prod_baseline_buyable.json` en `baseline.json` kwamen 36 nummers erbij, allemaal alleen via ebay.de, en verdween geen nummer. De productie van #605 telde al 9.177 met nog 60 Bol-records (zie `../../wave11c/release_summary.json`). De andere 36 zijn nummers die door #616 voor het eerst bij Bol verschenen, op 40 onderdeelnummers met al bestaande NL-koopdekking. Beide verzamelingen overlappen niet. Zie `reconciliation_616.json` voor de vergelijking per nummer, inclusief alle markten. De vergelijking gebruikt registerparen van nummer en product-ID voor de historische plaatsingen.

Voer vanuit de projectroot `node scripts/bol_20270102.mjs` uit om de beslissingen, tracking en marktvergelijking opnieuw te controleren. De standaardcontrole schrijft niets. De gerichte suites voor Bol, plaatsingen, decoder en UX-2C en de snelle kwaliteitspoort zijn lokaal geslaagd. Volledige releasechecks lopen in de PR.
