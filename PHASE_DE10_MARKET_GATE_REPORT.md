# Phase DE-10 — Amazon.de Market Gate Correction & Activation

**Datum:** 10 december 2026
**Basis:** DE-9, productiecommit `c070d38`
**Doel:** de Duitse markt mag geen Nederlands verzendbewijs eisen, en de Nederlandse
markt geen Duits bewijs. Daarna alle reeds bewezen Amazon.de-aanbiedingen koopbaar
maken voor Duitse bezoekers.

## 1. De keten en de blokkade

| Laag | Bestand | Wat er gebeurde |
| --- | --- | --- |
| Aanbiedingenregister | `src/affiliate/VerifiedOfferRegistry.js` | `registerOffer` en `setOfferStatus` weigerden `ACTIVE` voor `amazon.de` tenzij `shipping_to_nl_status === 'SHIPS_TO_NL_CONFIRMED'`. |
| Runtime selectie | idem, `getActiveOffer(s)` | Elke `amazon.de`-aanbieding werd overgeslagen zonder Nederlands bewijs, ook als het Duitse feit bevestigd was. |
| Statusbewaking | idem, `setShippingStatus` | Een Nederlandse terugdraai demoveerde een Duitse aanbieding naar `VERIFIED`, ook met geldig Duits bewijs. |
| Marktpoort | `src/affiliate/MarketContext.js` | Deed het al goed: `ships_to_nl` en `ships_to_de` zijn aparte feiten met eigen bewijs. |
| Duitse weergave | `src/components/de/GermanLayout.js` | Vroeg de resolver om alle markten, dus zonder marktcontext. |

De fout zat dus niet in de marktlaag maar in het register en de resolver: die
behandelden "leverbaar" als één globale eigenschap in plaats van een feit per markt.
Alle 1.829 ACTIVE Amazon.de-aanbiedingen droegen toevallig ook Nederlands bewijs,
dus er ging geen bestaande knop verloren — maar elke aanbieding met **alleen** Duits
bewijs kon niet ACTIVE worden of worden getoond.

## 2. De correctie

- `VerifiedOfferRegistry` heeft nu een marktgebonden poort: `isOfferConfirmedInMarket(offer, 'DE')`
  gebruikt `MarketContext` (`ships_to_de` + bewijs of verificatiemoment) en
  `isOfferConfirmedInMarket(offer, 'NL')` houdt de bestaande Nederlandse regel.
- `ACTIVE` vereist een bevestigde levering voor **ten minste één** markt die de
  aanbieding bedient. Duits bewijs is genoeg; Nederlands bewijs blijft een geldig
  alternatief, zodat niets bestaands zijn status verliest.
- Nieuw: `getActiveOffersForMarket(part, 'DE')` — dezelfde Two-Gate, caps,
  kill-switches en productievlag, maar met het Duitse leveringsfeit.
- `setShippingStatus` demoveert een Duitse aanbieding alleen als er **geen** geldig
  leveringsbewijs meer over is.
- Duits leveringsbewijs is een feit met een houdbaarheid van 30 dagen
  (`MAX_GERMAN_EVIDENCE_AGE_MS`). Verlopen bewijs faalt gesloten: geen bevestigde
  Duitse koopknop, en de aanbieding valt terug op de zoeklink.
- `getPartAffiliateOffers(part, name, { market: 'DE' })`; de Duitse pagina's vragen
  die markt expliciet. De Nederlandse route is ongewijzigd.

## 3. Bewijs

Bron: de openbare Amazon.de-productpagina met Duitse leveringslocatie
**Berlin 10115** (`scripts/de10_evidence_runner.cjs`, Cloud-browser). Positief bewijs
= HTTP 200, een Duitse leveringsbelofte voor postcode 10115 en een zichtbare
koopknop, zonder "kan niet aan dit adres worden geleverd" en zonder "derzeit nicht
verfügbar". Een captcha- of blokkeerpagina stopt de run en wordt nooit als "levert
niet" gelezen. De Amazon Creators API blijft in deze omgeving niet geautoriseerd.

| Post | Aantal |
| --- | --- |
| Kandidaten op Duitse pilotpagina's (prioriteit 1 en 2) | 223 |
| ASIN's gecontroleerd (elke onbewezen uitkomst één keer opnieuw) | 223 + 81 |
| Geldig Duits leveringsbewijs | **142** |
| Geen Duits leveringsbewijs → blijft `NEEDS_EVIDENCE` | 81 |
| Captcha-/blokkeerstops | 0 |
| Resterende wachtrij (buiten de Duitse pagina's) | 953 |

## 4. Uitkomst

| Meting | Voor | Na |
| --- | --- | --- |
| Amazon.de ACTIVE met Duits leveringsbewijs | 653 | **795** |
| Amazon.de aanbiedingen met Duits bewijs (alle statussen) | 664 | **806** |
| Unieke onderdelen met een directe Amazon.de-link | 648 | **790** |
| Onderdelen met voor het eerst een Duitse koopmogelijkheid | — | **112** |
| Nieuwe Duitse Amazon-koopknoppen | — | **142** |

Lokaal gerenderd met de productie-instellingen (`AMAZON_DIRECT_ASIN_ENABLED=true`):

| Duitse pagina | Directe `amazon.de/dp/`-links voor | na |
| --- | --- | --- |
| `/de/kettingzagen/ms-170/ersatzteile/` | 79 | 80 |
| `/de/kettingzagen/ms-260/ersatzteile/` | 93 | 94 |
| `/de/kettingzagen/ms-261/ersatzteile/` | 68 | 69 |
| `/de/kettingzagen/044/ersatzteile/` | 99 | 100 |
| `/de/bosmaaiers/fs-100/ersatzteile/` | 53 | 53 |
| `/de/kettingzagen/ht-70/ersatzteile/` | 39 | 87 |
| `/de/bosmaaiers/fs-300/ersatzteile/` | 54 | 58 |

Elke nieuwe knop gebruikt `tag=srihldecode00-21`; de Nederlandse tag komt op geen
enkele Duitse link voor.

## 5. Waarom 664 en 653 verschillen

Beide cijfers zijn juist en gaan over verschillende eenheden:

- **664** = unieke ASIN's met geldig Duits leveringsbewijs in het register.
- **653** = daarvan de aanbiedingen met status `ACTIVE`.
- Het verschil is **11** records. Alle 11 zijn door de Wave 6A-integriteitsaudit op
  `INCORRECT_MATCH_CONFIRMED` gezet (foutieve koppeling of verpakkingsklasse), en zij
  behouden hun bewijs. Zij zijn na DE-10 nog steeds niet koopbaar; dat is getest.

## 6. Bewaakte invarianten

- `offers_total_before = offers_total_after = 3579`: geen aanbieding toegevoegd of verwijderd.
- `statuses_changed = 0`, `dutch_records_changed = 0`.
- Amazon.nl ACTIVE blijft 1.617; geen enkel Nederlands record kreeg een Duits feit.
- eBay-bestanden ongewijzigd.
- Alleen Duitse bewijsvelden (`ships_to_de`, `shipping_status_de`,
  `shipping_evidence_de`, `last_shipping_verified_de`, `shipping_destinations_de`,
  `german_delivery_activation`) zijn geschreven.

## 7. Tests

`tests/de10_market_gate.test.js` (12 suites): NL ja/DE nee, NL nee/DE ja, beide,
geen van beide, geldige levering met falende Two-Gate, verlopen Duits bewijs,
aantoonbaar foutieve match, ongewijzigde NL-aanbieding, de resolver per markt, en de
data-invarianten van de batch. Twee bestaande Phase 70-verwachtingen zijn bijgewerkt
naar de nieuwe marktregel (een Duitse aanbieding zonder eigen Duits bewijs blijft
demoveren; met Duits bewijs niet).

Gerelateerde suites lokaal groen: DE-1 24/24, DE-3 26/26, DE-4 15/15, DE-4C 32/32,
DE-9 alle, AMAZON-DE-1 7/7, Phase 70 17/17.

## 8. Openstaand

1.034 ACTIVE Amazon.de-aanbiedingen hebben nog geen Duits bewijs. De wachtrij staat
in `data/affiliate/de10_candidates.json` (74 prioriteit 1, 7 prioriteit 2, 953
overig) en de runner pakt die vanaf de laatste positie op. De 74 prioriteit-1-postings
hebben na één hercontrole aantoonbaar geen Duitse leveringsbelofte.
