# Omkar discovery — eerste offline proef (11 december 2026)

## Resultaat en herkomst
Deze analyse gebruikt **uitsluitend bestaande** `output/phase110_amazon/search_hits_amazon_{nl,de}.json` uit main (archief 5 december 2026). Dit is **geen** live Omkar-ophaalrun en bewijst **niet** dat Omkar extra of nieuwe producten kan vinden. Geen Amazon-scraping uitgevoerd.

| Maatstaf | Amazon.nl | Amazon.de |
|---|---:|---:|
| Onderdeelnummers in cache | 201 | 141 |
| Zoekresultaatvermeldingen | 382 | 208 |
| Niet-gesponsorde vermeldingen met ASIN-formaat | 378 | 208 |
| Titels met exact gezochte OEM-nummer en geen ander gevonden 11-cijferig nummer | 338 | 206 |
| Vermeldingen met conflicterend 11-cijferig nummer | 26 | 2 |
| Vermeldingen zonder 11-cijferig titelnummer | 14 | 0 |
| Gesponsorde vermeldingen uitgesloten | 4 | 0 |

Let op: de nummerdetector is een heuristiek, geen OEM-identificatie. Tellen gebeurt per vermelding, niet per unieke ASIN of uniek onderdeel. 'Exacte titel' zegt niet dat ASIN/producttype/merk onafhankelijk is bewezen. De archiefrecords zijn reeds door eerdere fasen gezien; geen nieuwe discovery/activatie claimen.

### Voorbeelden die verdere verificatie vereisen
- DE onderdeel `11230302016` ASIN `B0FMF18VWY`: titel noemt pakking-/carburateurset; onderdeeltype kan afwijken.
- DE onderdeel `11236401704` ASIN `B0DTF18LSD`: titel noemt clutch sprocket cover; titelbewijs alleen.
- NL onderdeel `00003500525` ASIN `B0BBNC9C3K`: titel noemt tankdop en onderdeelnummer; merk/eigenlijk product nog te bewijzen.

### Aanpak voor echt Omkar-increment
1. Verkrijg expliciete toestemming/contractuele basis voor verzamelen en hergebruik van Amazon-data, of kies de officiële Creators API / toegestane productfeed.
2. Voer een gecontroleerde *live* Omkar NL/DE-run uit op een afgebakende GSC-onderdelensteekproef via `scripts/amazon_omkar_discovery_pilot.mjs`, alleen met bovenstaande toestemming.
3. Vergelijk (part, marketplace, ASIN) met alle bestaande zoekcache, NEEDS_EVIDENCE-dossiers en ACTIVE-registry. Rapporteer nieuwe unieke combinaties.
4. Promoveer alleen via bestaande onafhankelijk bewijs + Two-Gate + shipping; behoud de rest als NEEDS_EVIDENCE.
5. Geen schrijven naar productie of automatische claim van ACTIVE vanuit de proef.

## Huidige stand
- Read-only adapter op experiment-branch; CI succesvol.
- Live Omkar API niet aangesloten; geen sleutel of geautoriseerde toegang vastgesteld.
- Nieuwe ACTIVE: **0**; nieuwe door Omkar gevonden ASIN's: **niet gemeten**.
