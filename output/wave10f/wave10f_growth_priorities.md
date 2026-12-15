# WAVE10F — eerste koopmogelijkheden en bewijslevering

Gemeten: 2026-12-15T02:28:32.125Z

## Dekking per marktplaatscombinatie

| Markten met een kooplink | Onderdelen |
|---|---:|
| `ebay.nl` | 2688 |
| `ebay.de+ebay.nl` | 1452 |
| `ebay.de` | 1226 |
| `amazon.de+amazon.nl` | 904 |
| `amazon.de` | 383 |
| `amazon.nl` | 186 |
| `amazon.de+amazon.nl+ebay.de+ebay.nl` | 173 |
| `amazon.de+amazon.nl+ebay.nl` | 127 |
| `amazon.nl+ebay.de` | 96 |
| `amazon.de+amazon.nl+ebay.de` | 83 |
| `amazon.de+ebay.nl` | 64 |
| `amazon.de+ebay.de+ebay.nl` | 63 |
| `amazon.de+ebay.de` | 50 |
| `amazon.nl+ebay.de+ebay.nl` | 37 |
| `amazon.nl+ebay.nl` | 14 |

## Eerste-koopgaten

| Gat | Onderdelen |
|---|---:|
| Catalogusonderdelen zonder enige directe kooplink | 10934 |
| Koopbare onderdelen zonder Duitse kooplink | 2888 |
| Koopbare onderdelen zonder Nederlandse kooplink | 1659 |
| eBay zonder Amazon | 5366 |
| Amazon zonder eBay | 1473 |
| Beide providers | 707 |

## GSC-modellen met de grootste kloof

| Model | Tier | Onderdelen | Met kooplink | Gat |
|---|---|---:|---:|---:|
| MS 362 | P2 | 389 | 280 | 109 |
| MS 261 | P1 | 358 | 266 | 92 |
| MS 201 | P1 | 303 | 222 | 81 |
| FS 90 | P3 | 412 | 331 | 81 |
| MS 880 | P2 | 276 | 207 | 69 |
| BR 500 | P2 | 242 | 174 | 68 |
| FS 80 | P2 | 424 | 360 | 64 |
| BR 600 | P1 | 239 | 177 | 62 |
| BR 800 | P2 | 182 | 126 | 56 |
| MS 170 | P2 | 248 | 203 | 45 |

## Opbrengst per API-call (laatste dagrun)

- Nieuwe eerste kooplinks: **87** (DE 84, NL 3)
- API-calls: **654**
- Calls per eerste kooplink: **7.52**
- Eerste kooplinks per 1.000 calls: **133**
- Niveau: repositoryrapport van de dagrun, niet hetzelfde als nieuw zichtbaar in productie.

## Repositoryresultaat naast werkelijk live

- Repositoryresultaat (dagrunrapport, 2026-12-14T12:06:19.515Z): **87** eerste kooplinks bij **654** calls
- Werkelijk live (productie-API, 2026-12-15T02:27:49.109Z): **7546** unieke koopbare onderdelen; NL **7546**, DE **3755**
- Verschil sinds de vorige meting (2026-12-15T00:27:22.621Z): uniek 1, NL 1, DE 0

## Eerstvolgende querylijst voor eBay

| Kenmerk | Onderdelen |
|---|---:|
| In de wachtrij | 13822 |
| Geen enkele kooplink | 10934 |
| Wel NL, geen DE | 2888 |
| GSC-prioriteitsmodel | 1452 |
| Onderhoudsonderdeel | 168 |
| Reparatieonderdeel | 538 |
| Servicekit | 0 |

## Bewijslevering aan Agent 1

- Rijen beschikbaar: **267**, geleverd: **267**, niet geleverd: **0**
- Zonder enige kooplink: **0**
- Zonder Duitse kooplink: **12**
- eBay zonder Amazon: **3**

Bewijs is niet opnieuw geëxtraheerd: de Wave 10D-rijen zijn ongewijzigd hergebruikt.

## Kennisbank

- Verificatierun: 49409200743
- Status: READY · OEM-nummers: 151 · modelrelaties: 302 · GTIN's: 0
- Documentaire fitments in de kennisbank: 279 · onderdelen buiten de catalogus: 88
- Geen nieuwe extractie en geen eBay-calls in deze meting.
