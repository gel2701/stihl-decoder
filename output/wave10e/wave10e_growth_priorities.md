# Wave 10E — eerste koopmogelijkheden en bewijslevering

Gemeten: 2026-12-15T00:27:22.621Z

## Dekking per marktplaatscombinatie

| Markten met een kooplink | Onderdelen |
|---|---:|
| `ebay.nl` | 2688 |
| `ebay.de+ebay.nl` | 1453 |
| `ebay.de` | 1226 |
| `amazon.de+amazon.nl` | 903 |
| `amazon.de` | 382 |
| `amazon.nl` | 187 |
| `amazon.de+amazon.nl+ebay.de+ebay.nl` | 172 |
| `amazon.de+amazon.nl+ebay.nl` | 127 |
| `amazon.nl+ebay.de` | 97 |
| `amazon.de+amazon.nl+ebay.de` | 82 |
| `amazon.de+ebay.nl` | 64 |
| `amazon.de+ebay.de+ebay.nl` | 62 |
| `amazon.de+ebay.de` | 50 |
| `amazon.nl+ebay.de+ebay.nl` | 38 |
| `amazon.nl+ebay.nl` | 14 |

## Eerste-koopgaten

| Gat | Onderdelen |
|---|---:|
| Catalogusonderdelen zonder enige directe kooplink | 10935 |
| Koopbare onderdelen zonder Duitse kooplink | 2889 |
| Koopbare onderdelen zonder Nederlandse kooplink | 1658 |
| eBay zonder Amazon | 5367 |
| Amazon zonder eBay | 1472 |
| Beide providers | 706 |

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

## Eerstvolgende querylijst voor eBay

| Kenmerk | Onderdelen |
|---|---:|
| In de wachtrij | 13824 |
| Geen enkele kooplink | 10935 |
| Wel NL, geen DE | 2889 |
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
