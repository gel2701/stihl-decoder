# Phase AMAZON-DE-1 — Existing Evidence Activation

**Datum:** 7 december 2026
**Doel:** de Duitse site rechtstreeks koopbare STIHL-onderdelen geven door bestaande
Amazon-bewijzen te hergebruiken, zonder de eBay-bewijsverversing of de Duitse
indexatie te wijzigen.

## 1. Uitgangssituatie

De Duitse onderdelenpagina's (`/de/:categorie/:model/ersatzteile/`) toonden **0**
directe Amazon.de-kooplinks. Alleen eBay.de en marktplaats-zoeklinks stonden erop,
terwijl de onderdelen wél in de ACTIVE-registry zaten.

Twee oorzaken:

1. **Marktpoort.** `src/affiliate/MarketContext.js` eist per land een eigen
   leveringsfeit. Alle 1.842 ACTIVE Amazon.de-aanbiedingen droegen uitsluitend
   Nederlands bezorgbewijs (`shipping_to_nl_status: SHIPS_TO_NL_CONFIRMED`,
   `shipping_destination_country: NL`) en dus geen `ships_to_de`. De Duitse
   marktlaag classificeerde ze terecht als `NEEDS_EVIDENCE`.
2. **Velden gingen verloren.** `VerifiedOfferRegistry.registerOffer()` bouwt een
   genormaliseerd record met een vaste veldenlijst. Een Duits leveringsfeit op een
   record kwam daardoor nooit bij de marktlaag aan, ook niet als het bestond.

## 2. Inventaris (`scripts/amazon_de1_inventory.mjs`, read-only)

| Post | Aantal |
| --- | --- |
| Amazon.nl ACTIVE aanbiedingen (unieke ASIN's/onderdelen) | 1.638 |
| Amazon.de aanbiedingen / waarvan ACTIVE | 1.846 / 1.842 |
| Unieke Amazon.de ASIN's | 1.842 |
| ASIN's die al op Amazon.nl bewezen zijn (hergebruik) | 495 |
| Onderdelen met zowel een NL- als een DE-aanbieding | 1.299 |
| Amazon.de-aanbiedingen met Duits leveringsbewijs (vóór deze fase) | 0 |
| Onderdelen met een Amazon.de-aanbieding maar zonder Duitse kooplink | 1.691 |
| Duitse pilotpagina's: modellen / gedocumenteerde onderdelen | 24 / 2.590 |
| Pilotonderdelen zonder enige Duitse directe kooplink | 1.970 |

De productidentiteit (Two-Gate) en de levenscyclus zijn niet opnieuw beoordeeld:
die waren al bewezen. Wat ontbrak was één apart feit per aanbieding — levert deze
ASIN daadwerkelijk in Duitsland.

## 3. Ontbrekende API-autorisatie

De Amazon Creators API is in deze omgeving **niet geautoriseerd**. Ontbrekend:

- `AMAZON_CREATORS_CLIENT_ID`
- `AMAZON_CREATORS_CLIENT_SECRET`
- `AMAZON_CREATORS_CREDENTIAL_VERSION` (3.2)
- `AMAZON_CREATORS_PARTNER_TAG_DE`

De Duitse partner-tag `srihldecode00-21` is wél aanwezig en correct
(`AMAZON_ASSOCIATE_TAG_DE`), en elke geactiveerde link gebruikt die tag.

## 4. Gebruikte bewijsbron

Omdat de API ontbreekt, is het **openbare amazon.de-productpagina-bewijs** gebruikt
(`scripts/amazon_de1_evidence_runner.cjs`, uitgevoerd in de Cloud-browser):

- De sessie staat op de Duitse leveringslocatie **Berlin 10115** (één keer ingesteld,
  daarna per ASIN hergebruikt).
- Per ASIN wordt `https://www.amazon.de/dp/<ASIN>` geladen en de buybox gelezen.
- Alleen dit geldt als positief bewijs: HTTP 200, een Duitse leveringsbelofte voor
  postcode 10115, een bruikbare koopknop, geen "kan niet aan dit adres worden
  geleverd" en geen "derzeit nicht verfügbar".
- Een captcha- of blokkeerpagina stopt de run en wordt **nooit** als "levert niet"
  gelezen. Een andere postcode in de leveringsregel maakt het bewijs ongeldig.
- Beschikbaarheid ("Auf Lager") is nadrukkelijk géén leveringsbewijs.

Resultaat: 741 ASIN's gecontroleerd, 664 met een geldig Duits leveringsbewijs.

## 5. Uitkomst

| Post | Aantal |
| --- | --- |
| Amazon.de-aanbiedingen met Duits leveringsbewijs | **664** |
| Onderdelen met een nieuwe Duitse Amazon-kooplink | **659** |
| Onderdelen met hun **eerste** Duitse Amazon-kooplink | **659** |
| Onderdelen met voor het eerst **überhaupt** een Duitse kooplink | **583** |
| Kandidaten zonder Duits leveringsbewijs (blijven `NEEDS_EVIDENCE`) | 1.178 |

Lokaal gerenderd met de productieomgeving (`AMAZON_DIRECT_ASIN_ENABLED=true`):

| Duitse pagina | Directe `amazon.de/dp/`-links |
| --- | --- |
| `/de/kettingzagen/ms-170/ersatzteile/` | 80 |
| `/de/kettingzagen/ms-180/ersatzteile/` | 78 |
| `/de/kettingzagen/ms-211/ersatzteile/` | 61 |
| `/de/kettingzagen/ms-230/ersatzteile/` | 92 |
| `/de/kettingzagen/ms-250/ersatzteile/` | 89 |
| `/de/kettingzagen/ms-260/ersatzteile/` | 89 |
| `/de/kettingzagen/ms-261/ersatzteile/` | 65 |
| `/de/kettingzagen/ms-361/ersatzteile/` | 85 |

## 6. Bewaakte invarianten

- `offers_total_before = offers_total_after = 3536`: geen aanbieding toegevoegd of
  verwijderd.
- `statuses_changed = 0`: geen enkele levenscyclusstatus gewijzigd, niets
  gedeactiveerd.
- `dutch_records_changed = 0`: geen enkel Nederlands record aangepast; de Nederlandse
  pagina's houden hun `amazon.nl`- en `amazon.de`-links.
- Alleen `srihldecode00-21` op Amazon.de-links; de NL-tag `srihldecoder2-21` komt niet
  op een Duitse link voor.
- Een Duits feit zonder bewijs blijft fail-closed `NEEDS_EVIDENCE`.

## 7. Wat er technisch is toegevoegd

| Bestand | Rol |
| --- | --- |
| `scripts/amazon_de1_inventory.mjs` | read-only inventaris + prioriteitswachtrij |
| `scripts/amazon_de1_evidence_runner.cjs` | herstartbare leveringsbewijs-runner (browser) |
| `scripts/amazon_de1_activate.mjs` | past bewijs toe, bewaakt de invarianten |
| `src/affiliate/VerifiedOfferRegistry.js` | geeft de Duitse feiten door aan de marktlaag |
| `tests/amazon_de1_german_activation.test.js` | 7 contracttests |

## 8. Resterend werk (geen nieuwe onderzoeksronde nodig)

1.178 Amazon.de-aanbiedingen hebben nog geen Duits bewijs. De wachtrij staat in
`data/affiliate/amazon_de1_candidates.json` en de runner pakt die vanaf de laatste
positie op. Verdere uitbreiding loopt na de Duitse lancering door.

## 9. Blokkades

- **Creators API:** vier variabelen ontbreken (zie §3). Zonder die autorisatie blijft
  het productpagina-bewijs de enige toegestane bron, en dat is per ASIN één paginabezoek.
- **Render API:** de integratie geeft `Unauthorized` (`RENDER_LIST_SERVICES`,
  `RENDER_UPDATE_ENV_VAR`). Daardoor kan `DE_INDEX_APPROVED=true` niet via de
  Render-API worden gezet; de vlag is daarom in `render.yaml` vastgelegd.
- **Render-dashboard (open):** de productie-service `stihl-decoder` neemt de
  `envVars` uit `render.yaml` niet over. Na de deploy van `a998eec` sturen de
  Duitse pagina's nog `noindex, follow` en staat `/de/` niet in de sitemap. De
  vlag moet één keer in het dashboard worden gezet: service `stihl-decoder` →
  *Environment* → `DE_INDEX_APPROVED` = `true` → *Save*; of, als de service via
  een Blueprint is aangemaakt, *Manual Sync* op die Blueprint.

## 10. Mijlpaal A — Amazon.de end-to-end op productie

Na de squash-merge (`a31028f`) heeft de auto-deploy van Render de nieuwe registry
uitgerold. Productie `/de/kettingzagen/ms-261/ersatzteile/`:

| Meting | Uitkomst |
| --- | --- |
| Directe Amazon.de-koopknoppen (`DIRECT_ASIN`) | **70** |
| Directe eBay.de-koopknoppen (`DIRECT_EBAY_ITEM`) | **35** |
| Zoeklinks (fallback voor onderdelen zonder bewijs) | 389 |
| Amazon.de-tag | 247× `tag=srihldecode00-21`, 0× de NL-tag |

Voorbeeldlink: `https://amazon.de/dp/B01BBV75KE?tag=srihldecode00-21`.

## 11. Mijlpaal B — lanceercontrole

**Lokale readiness (`node scripts/de3_launch_readiness.mjs --require-launch`):**

- exit 0, alle structurele checks PASS, inclusief juridisch profiel (§ 5 DDG,
  Datenschutzerklärung), canonical, robots, 1× h1, JSON-LD, hreflang-gate,
  `rel="sponsored nofollow"` op elke marktplaatslink, Duitse eBay-parameters 0 fout,
  Amazon.de-parameters 0 fout, 97 bevestigde verzendregels en 239 zoekonly-meldingen.
- Enige resterende blokkade in dat rapport: `DE_INDEX_APPROVED` staat op false.

**Productiecontrole (`node scripts/de4_production_verification.mjs`):**

- **35/35 geslaagd**, exit 0.
- 24/24 pilotmodelpagina's bereikbaar met elk een eigen canonical; eBay.de-rotatie,
  campagne-id en Amazon.de-tag kloppen op elke pilotpagina.
- Sitemap 1.868 URL's zonder Duitse URL's (gate nog dicht), robots.txt verwijst naar de
  sitemap, juridische pagina's 200, Nederlandse pagina's ongewijzigd met 258 directe
  aanbiedingsgroepen.

**Conclusie:** inhoudelijk, juridisch en technisch is Duitsland groen; de enige
reststap is de indexatievlag. Die staat in `render.yaml`
(`DE_INDEX_APPROVED=true`) maar wordt door de Render-service niet toegepast:
na de deploy van `a998eec` sturen de Duitse pagina's nog steeds
`noindex, follow` en ontbreekt `/de/` in de sitemap. Zodra de vlag in het
Render-dashboard staat, krijgt de site `index, follow`, komen de Duitse URL's in
de sitemap en opent hreflang NL↔DE (flipgedrag gedekt door
`tests/de3_german_launch_readiness.test.js`, 24/24 groen).
