# Fase DE-2B — Duitse marktuitbreiding (productierapport)

**Datum:** 5 december 2026
**Startpunt:** `main` @ `2461f063` (PR #228, DE-2)
**Resultaat:** **2.031 ACTIVE Duitse affiliatelinks** op **908 onderdelen** (was 1.603 / 755), Nederlandse aanbiedingen ongewijzigd op 11.328.

---

## A — Controle van de bestaande Duitse activaties

`node scripts/de2b_audit_de_active.mjs` controleert elke Duitse ACTIVE-aanbieding op vijf losse feiten:

| Controle | Resultaat |
| :--- | ---: |
| Productidentiteit (ACCEPT, publiceerbaar matchtype, onderdeelnummer in MPN/titel of aantoonbaar gecorreleerd) | 2.031 / 2.031 |
| Onderdeel bestaat in de canonieke catalogus | 2.031 / 2.031 |
| Nederlandse Two-Gate-feiten intact | 2.031 / 2.031 |
| Geldig Duits verzendbewijs (HTTP 200, `deliveryCountry:DE`, `EBAY_DE`, gekoppeld aan ditzelfde item, < 30 dagen) | 2.031 / 2.031 |
| Affiliate-parameters (ebay.de, campagne `5339245312`, rotatie `707-53477-19255-0`) | 2.031 / 2.031 |
| **Afwijkingen** | **0** |

Aanbiedingen die voor beide landen ACTIVE zijn: **2.031**, en alle 2.031 hebben aantoonbaar zowel het Nederlandse als het Duitse bewijs (geen enkele aanbieding leunt op het bewijs van het andere land). 556 listings staan onder beide marktlabels (ebay.nl- en ebay.de-variant van dezelfde advertentie); dat is geen dubbel record — per markt bestaat er precies één record, elk met de eigen rotatie. Er hoefde niets gerepareerd of gedeactiveerd te worden.

---

## B — Amazon.de: exacte autorisatie die ontbreekt

| Item | Status |
| :--- | :--- |
| `AMAZON_CREATORS_API_KEY` | **ontbreekt** |
| `AMAZON_CREATORS_API_SECRET` | **ontbreekt** |
| Aanwezige Amazon-configuratie | alleen `AMAZON_ASSOCIATE_TAG_NL` en `AMAZON_ASSOCIATE_TAG_DE` (tagnamen, geen API-toegang) |
| Kandidaten | 1.833 Amazon.de-aanbiedingen, allemaal met uitsluitend Nederlands bezorgbewijs |
| Nieuwe ACTIVE | **0** |

Zonder die twee variabelen is er geen geautoriseerde bron voor Duitse leveringsgeschiktheid. Er zijn geen sleutels aangenomen of aangemaakt, geen Amazon-domein als bewijs gebruikt en geen enkel record geactiveerd. Zodra de referenties in de omgeving staan, kan dezelfde vier-poortencontrole (productmatch → voorraad → DE-levering → tag) op de 1.833 kandidaten worden uitgevoerd; de bestaande ASIN- en productmatchbewijzen worden dan hergebruikt.

---

## C — eBay-uitbreiding: 428 extra Duitse aanbiedingen

De 672 kandidaten zijn met **nieuwe** querystrategieën benaderd (nooit een herhaling van een al geprobeerde zoekopdracht per onderdeel):

| Strategie | Nieuwe activaties |
| :--- | ---: |
| `STIHL <onderdeelnummer>` | 320 |
| GTIN/EAN (via `validateGtin`) | 101 |
| Duitse titelwoorden + onderdeelnummer | 6 |
| Onderdeelnummer met streepjes (`0000-642-1239`) | 1 |
| **Totaal nieuw ACTIVE** | **428** |

- 169 onderdelen zonder enige Duitse kooplink kregen voorrang; **153** daarvan hebben nu een directe Duitse kooplink.
- Elke strategie is per onderdeel vastgelegd in `de_activation.strategies`, zodat dezelfde zoekopdracht niet nog eens wordt betaald.
- 244 kandidaten (16 onderdelen) blijven `NEEDS_EVIDENCE`: geen van de vier queryvarianten gaf die listings terug onder `deliveryCountry:DE`. Niet afgeschreven — NL-status intact, zoeklink op de Duitse pagina.

**API-verbruik:** 650 Browse-calls in de runs (inclusief dry-runs); quotummeter 1.750 → 1.110 van 5.000/dag (reset 06-12 08:00 UTC). Geen 429, geen retries, geen enkel call buiten het budget.

---

## Totalen

| Meting | Voor DE-2B | Na DE-2B |
| :--- | ---: | ---: |
| ACTIVE Nederland | 11.328 | **11.328** (0 verloren) |
| ACTIVE Duitsland | 1.603 | **2.031** |
| ACTIVE in beide landen | 1.603 | **2.031** |
| Onderdelen met directe Duitse kooplink | 755 | **908** |
| Nieuwe unieke koopbare onderdelen (DE) | — | **+153** |
| NL-bewijzen verloren | 0 | **0** |
| DE NEEDS_EVIDENCE (aanbiedingen) | 2.505 | **2.077** (1.833 Amazon + 244 eBay) |

**Duitse modeldekking (24 pilotmodellen):** **620 van de 2.590** gedocumenteerde onderdelen hebben een directe Duitse kooplink (was 528; +92). Alle 24 modellen hebben dekking.

---

## Code

| Bestand | Wijziging |
| :--- | :--- |
| `src/affiliate/DeMarketActivation.js` | `buildDeQueryLadder()`: strategieladder die nooit een geprobeerde zoekopdracht herhaalt (part → GTIN → `STIHL <part>` → dashed → titel). |
| `scripts/de2b_audit_de_active.mjs` | **Nieuw.** Read-only controle van alle Duitse ACTIVE-aanbiedingen; `--fix` trekt alleen ongeldig DE-bewijs in en raakt NL nooit. |
| `scripts/de2b_enrich_ebay_de.mjs` | **Nieuw.** Herstartbare verrijkingsrunner met voorrang voor onderdelen zonder DE-link, strategieboekhouding en quotumbewaking. |
| `tests/de2_de_activation.test.js` | 14 tests (was 13), inclusief de strategieladder. |
| `data/affiliate/de2b_audit.json`, `data/affiliate/de2b_activation_report.json` | Audituitkomst en batchrapport. |

Noindex ongewijzigd: `/de/` blijft `X-Robots-Tag: noindex, follow`, sitemap bevat 0 Duitse URL's.

---

## Tests

- `node tests/de2_de_activation.test.js` → **14/14**
- `node scripts/de2b_audit_de_active.mjs` → 2.031 gecontroleerd, **0 afwijkingen**
- `node tests/de1_german_market.test.js` → **24/24**
- `npm run test:gate` → **7/7**, exit 0
- `multi_marketplace_buttons`, `phase81_1_offer_visibility`, `render_www_alignment`, `phase54c_parts_seo` → geslaagd
- Live: `/de/kettingzagen/ms-261/ersatzteile/` → 35 directe eBay.de-links (was 25), 0 eBay.nl/Amazon.nl-links, `rel="sponsored nofollow noopener"`

---

## Resterende blockers

1. **Amazon.de (1.833):** `AMAZON_CREATORS_API_KEY` + `AMAZON_CREATORS_API_SECRET` ontbreken.
2. **eBay.de (244 / 16 onderdelen):** alle vier de querystrategieën uitgeput; nieuwe informatie nodig (bijv. nieuwe GTIN's of een verse listing) of herkansing na 7 dagen.
3. **Indexatie:** § 5 DDG Anbieterkennzeichnung, eigen Datenschutzseite en redactionele review staan nog open.

## Volgende uitvoerbare opdracht (DE-2C)

1. Creators-referenties plaatsen → Amazon.de-batch van 1.833 kandidaten door de bestaande poort.
2. Voor de 16 onderdelen zonder Duitse kooplink: listing-verversing afwachten (7 dagen) of GTIN-verrijking toevoegen aan de onderdelen catalogus.
3. Juridische pagina's afronden → `DE_INDEX_APPROVED=true` en `/de/` in de sitemap.
