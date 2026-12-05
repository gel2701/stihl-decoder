# Fase DE-2 — Duitse affiliate-activatie (productierapport)

**Datum:** 5 december 2026
**Startpunt:** `main` @ `652f7ca` (PR #227, DE-1, squash-merged)
**Resultaat in één regel:** **1.603 nieuwe ACTIVE Duitse affiliatelinks** op **755 onderdelen**, bewezen met de officiële eBay Browse `deliveryCountry:DE`-filter; Nederlandse aanbiedingen volledig ongewijzigd.

---

## 1. DE-1 afgerond

| Controle | Uitkomst |
| :--- | :--- |
| PR #227 CI | 5/5 checks groen (`node-contract-tests`, `browser-e2e`, `trust-audit`, `harvester`, `quality-gate`) |
| Nieuwe regressies | Geen; de vier bekende afwijkingen zijn identiek op schone `main` (`d274864`) |
| Merge | Squash-merge naar `main` → `652f7ca` |

### Meetdefinitie: 11.328 versus 11.346

Beide getallen zijn correct en meten iets anders:

| Definitie | Aantal | Bron |
| :--- | ---: | :--- |
| Aanbiedingen met store-status `ACTIVE` | **11.346** | 3.452 Amazon + 7.894 eBay |
| Daarvan met bevestigde **Nederlandse** levering (`audit.NL.confirmed`) | **11.328** | DE-1-rapport |

Het verschil is precies **18 Amazon-records** die `ACTIVE` zijn (productidentiteit en affiliate-toegang in orde) maar waarvan `shipping_to_nl_status` niet `SHIPS_TO_NL_CONFIRMED` is. De DE-1-telling is dus de strengere, publicatiegerichte maat; de 11.346 is de ruwe storetelling. Er is geen aanbieding verdwenen: na DE-2 geldt nog steeds **11.328 NL-bevestigd / 11.346 ACTIVE**.

---

## 2. Werkwijze Duitse activatie

- **Bewijsbron:** één Browse-zoekopdracht per onderdeelnummer op `EBAY_DE` met `filter=deliveryCountry:DE` en `X-EBAY-C-ENDUSERCTX` met `country=DE`. Alleen bij HTTP 200 en een teruggegeven `itemId` is levering naar Duitsland bewezen — dezelfde evidenceklasse die de Nederlandse pipeline gebruikt.
- **Geen vermenging:** het Nederlandse bewijs (`deliveryCountry:NL`) wordt nooit als Duits bewijs gebruikt en andersom. `ships_to_de`, `shipping_status_de`, `shipping_evidence_de` en `last_shipping_verified_de` staan volledig los van de NL-velden.
- **Efficiëntie:** 2.275 kandidaten verdelen zich over **924 unieke onderdeelnummers**; één bewezen zoekopdracht activeert dus alle aanbiedingen van dat onderdeel. Per onderdeel is precies één API-call gedaan.
- **Hergebruik:** kandidaten met verse DE-evidence (< 30 dagen) worden overgeslagen; mislukte kandidaten krijgen een `de_activation`-registratie met tijdstip en worden 7 dagen niet opnieuw bevraagd.
- **Quotum:** vooraf gemeten via de Developer Analytics `rate_limit`-endpoint (0 Browse-calls). Verbruik deze batch: **924 calls** (2.670 → 1.770 resterend, daglimiet 5.000, reset 2026-12-06 08:00 UTC). Geen 429, geen retries.
- **Geen nieuwe Browse-batches** buiten dit quotum; bij uitputting was de batch gestopt en had alleen de rapportage doorgelopen.

---

## 3. KPI's per marktplaats

| KPI | Amazon.de | eBay.de |
| :--- | ---: | ---: |
| Kandidaten verwerkt | 0 van 1.833 | **2.275 van 2.275** |
| Nieuwe ACTIVE-aanbiedingen | 0 | **1.603** |
| Onderdelen met eerste DE-kooplink | 0 | **755** |
| Bestaand bewijs hergebruikt | 0 | 0 (geen DE-bewijs aanwezig) |
| Nieuw verzendbewijs gevonden | 0 | **1.603** |
| NEEDS_EVIDENCE | **1.833** | **672** |
| REJECTED | 0 | 0 |

**Waarom Amazon.de 0 blijft:** de 1.833 Amazon.de-kandidaten hebben uitsluitend Nederlands bezorgbewijs; geen enkel record bevat `shipping_destination_country = DE`. Amazon levert zijn leveringsinformatie alleen via de Creators API, en die autorisatie ontbreekt in deze omgeving. Er is geen bewijs verzonnen en geen Amazon-domein als bewijs aangenomen. Zodra de Creators API-referenties beschikbaar zijn, kan dezelfde poort (productmatch + beschikbaarheid + DE-levering + tag) worden toegepast.

**Waarom 672 eBay-kandidaten NEEDS_EVIDENCE blijven:** de `deliveryCountry:DE`-zoekopdracht gaf die listings niet terug (niet beschikbaar voor DE, uitverkocht, of titel bevat het onderdeelnummer niet). Ze zijn niet afgeschreven: ze houden hun NL-status, staan als zoeklink op de Duitse pagina en worden na de cooldown opnieuw bevraagd.

---

## 4. Totalen (voor → na)

| Meting | Voor DE-2 | Na DE-2 |
| :--- | ---: | ---: |
| ACTIVE NL (bevestigd) | 11.328 | **11.328** |
| ACTIVE DE (bevestigd) | 0 | **1.603** |
| ACTIVE in beide landen | 0 | **1.603** |
| Onderdelen met DE-kooplink | 0 | **755** |
| DE NEEDS_EVIDENCE (aanbiedingen) | 4.108 | **2.505** (1.833 Amazon + 672 eBay) |
| NL-bewijzen verloren | 0 | **0** |

**Dekking Duitse pilot (24 modellen):** alle **24/24** modellen hebben nu minstens één directe Duitse kooplink; **528 van de 2.590** gedocumenteerde pilotonderdelen (20,4%) zijn direct koopbaar, verdeeld over bijv. MS 170 (51), MS 260 (80), 044 (83), FS 100 (79), FS 350 (74).

---

## 5. Wat er in de code is veranderd

| Bestand | Wijziging |
| :--- | :--- |
| `src/affiliate/DeMarketActivation.js` | **Nieuw.** DE-evidence, versheidscheck, marktgebonden URL-validatie, activatiebesluit en het schrijven van DE-feiten zonder NL-velden aan te raken. |
| `src/affiliate/EbayBrowseApiClient.js` | **Nieuw:** `searchPartSummariesForDelivery()` — één country-scoped Browse-zoekopdracht die ruwe summaries teruggeeft; de Nederlandse paden zijn niet aangeraakt. |
| `src/affiliate/EbayOfferStore.js` | Store is nu **bestemmingsgebonden**: een aanbieding is opslaanbaar met NL-bewijs, DE-bewijs of beide; DE-velden worden bewaard. |
| `src/affiliate/EbayAffiliateProvider.js` | Geeft de DE-feiten door en levert ook aanbiedingen die alleen voor Duitsland bewezen zijn (nodig zodra DE-only aanbiedingen ontstaan). |
| `scripts/de2_activate_ebay_de.mjs` | **Nieuw.** Quotumgestuurde, herstartbare activatiebatch met checkpoint, cooldown en rapportage. |
| `tests/de2_de_activation.test.js` | **Nieuw.** 13 contracttests (evidence, versheid, marktgebondenheid, NL-behoud, store-schema, 429-afhandeling). |
| `package.json` | `activate:de2`, `test:de2`. |

Geen wijziging aan de noindex-instelling: `/de/` blijft `noindex` en staat niet in de sitemap.

---

## 6. Testresultaten

| Check | Uitkomst |
| :--- | :--- |
| `node tests/de2_de_activation.test.js` | **13/13** |
| `node tests/de1_german_market.test.js` | **24/24** (geen NL/DE-regressie) |
| `npm run test:gate` (Stage A + Stage B) | **7/7**, exit 0 |
| `multi_marketplace_buttons`, `phase81_1_offer_visibility`, `render_www_alignment`, `phase54c_parts_seo`, `phase54d_part_indexation_pilot`, `phase54b_homepage_parts_ux` | geslaagd |
| Store-integriteit | 7.894 eBay-records, 0 dubbele sleutels, 1.603 met DE-evidence + datum, 1.603 met ebay.de-URL en rotatie `707-53477-19255-0`, 0 NL-feiten verloren |
| Duitse pagina's (live, poort 3001) | `/de/kettingzagen/ms-170/ersatzteile/` → 29 directe eBay.de-links + 171 zoeklinks, 0 eBay.nl/Amazon.nl-links, alle links `rel="sponsored nofollow noopener"`; `/de/ersatzteil/42381490600/` → 1 directe DE-link |

---

## 7. Resterende blockers

1. **Amazon.de:** Creators API-toegang ontbreekt; zonder die bron kan leveringsbewijs niet worden vastgesteld (1.833 kandidaten).
2. **eBay.de:** 672 listings niet teruggegeven onder `deliveryCountry:DE`; nieuwe queryvarianten en GTIN-zoekacties nodig binnen het resterende dagquotum.
3. **Juridisch/redactioneel:** Anbieterkennzeichnung (§ 5 DDG) en eigen Datenschutzseite ontbreken nog; daarom blijft `DE_INDEX_APPROVED` uit.

---

## 8. Volgende uitvoerbare opdracht (DE-2b)

1. **eBay-herkansing (672 kandidaten, 169 onderdelen):** na de 7-daagse cooldown opnieuw bevragen met (a) GTIN/EAN-query, (b) titelquery zonder onderdeelnummer, (c) `EBAY_NL`-listing met `deliveryCountry:DE` voor grensoverschrijdende aanbiedingen. Budget: resterend dagquotum minus 200 reserve.
2. **Amazon.de ontsluiten:** Creators API-referenties plaatsen; daarna dezelfde vier poorten toepassen en `ships_to_de` schrijven met `shipping_evidence_de`.
3. **Indexatie pas daarna:** juridische pagina's afronden → redactionele review → `DE_INDEX_APPROVED=true` en `/de/` in de sitemap.
