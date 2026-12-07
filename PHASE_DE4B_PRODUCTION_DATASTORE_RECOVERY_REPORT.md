# Phase DE-4B — Productie-datastoreherstel en Duitse lancering

Datum: 2026-12-07
Basis: PR #237 / `de6fbf4`

## Uitkomst in één regel

De 2.031 geverifieerde Duitse eBay-aanbiedingen worden nu door de productieserver
uitgeleverd als directe kooplinks, zonder dat de productie-disk is aangeraakt:
de server past de in de repository vastgelegde Duitse verzendbewijzen read-only
toe. De juridische configuratie is nog niet compleet, dus de indexatiegate
blijft dicht.

## 1. Productietoegang

Onderzocht: Render-integratie (`render_bahama-patio`), omgevingsvariabelen van
deze werkruimte, `src/affiliate/AffiliateStoragePaths.js`, en de productie-HTTP.

- `RENDER_LIST_SERVICES`, `RENDER_LIST_DISKS` en `RENDER_LIST_OWNERS` geven nog
  steeds `Unauthorized`. Er is dus geen lees- of schrijftoegang tot de Render
  workspace, de service, de env-variabelen of de persistent disk.
- In deze werkruimte is `/var/data` afwezig en zijn `AFFILIATE_DATA_DIR`,
  `EBAY_OFFER_STORE_PATH` en `RENDER_DISK_PATH` niet gezet.

Daarmee is de **werkelijke productielocatie niet vast te stellen** vanuit deze
omgeving. Volgens de resolveerorde van `resolveStorageRoot()` is het pad op
Render een van: `AFFILIATE_DATA_DIR` → `EBAY_OFFER_STORE_PATH` →
`RENDER_DISK_PATH` → `/var/data` → `<project>/data`.

Benodigde toegangsactie: een Render API-key met workspace-scope, gekoppeld aan
de Render-integratie (of toegang tot de servicepagina). Zonder die toegang kan
`node scripts/de4_datastore_sync.mjs --apply` niet op de productiehost worden
uitgevoerd en is er ook geen backup van de actieve store te maken.

## 2. Duitse aanbiedingen naar productie

Omdat de disk niet bereikbaar is, is gekozen voor een **read-only fallback** in
plaats van een schrijfactie op productie:

`src/affiliate/GermanRepositoryEvidence.js`

- Leest de committed store `data/affiliate/ebay_offers.json` (2.031 bevestigde
  Duitse aanbiedingen op 908 onderdelen).
- Accepteert een record alleen als de hele keten klopt: `marketplace EBAY_DE`,
  `decision ACCEPT`, `status ACTIVE`, `ships_to_de === true`,
  `shipping_status_de === 'SHIPS_TO_DE_CONFIRMED'`, `shipping_evidence_de`
  bevestigd voor `delivery_country = DE`, en `last_shipping_verified_de` gelijk
  aan `confirmed_at` (binnen één minuut).
- Past `isDeEvidenceFresh()` toe: bewijs ouder dan 30 dagen wordt **niet**
  opnieuw als bevestigd gepubliceerd.
- Voegt alleen de Duitse feiten toe aan het aanbod dat de server al serveert
  (`ships_to_de`, `shipping_status_de`, `shipping_evidence_de`,
  `last_shipping_verified_de`, met `de_activation.evidence_source =
  'REPOSITORY_EVIDENCE_FALLBACK'`). Prijs, titel, URL en alle Nederlandse
  feiten blijven ongewijzigd.
- Voegt een geverifieerd Duits aanbod toe wanneer de runtime-store voor dat
  onderdeel helemaal geen Duits bewijs heeft, zodat het directe kooppad blijft
  bestaan.
- Schrijft niets: geen vervanging, geen delete, geen extra record in de
  productiestore.
- Kill switch: `DE_REPOSITORY_EVIDENCE_FALLBACK=false`.

Aangesloten op:
- `loadEbayCachedOffers()` in `src/affiliate/EbayOfferStore.js` (de map die
  `EbayAffiliateProvider` gebruikt voor de koopknoppen).
- `collectGermanPilotStats()` in `src/i18n/dePilotStats.js`, zodat de
  dekkingscijfers op `/de/` dezelfde werkelijkheid beschrijven als de pagina's.

Lokaal bewezen met een store die géén Duitse bewijzen bevat (alle 7.894
aanbiedingen, `ships_to_de = false`):

| Route | Fallback aan | Fallback uit |
| --- | --- | --- |
| `/de/kettingzagen/ms-170/ersatzteile/` | 38 direct / 38 bevestigd | 0 / 0 |
| `/de/kettingzagen/ms-260/ersatzteile/` | 69 direct / 69 bevestigd | 0 / 0 |
| `/de/kettingzagen/ms-261/ersatzteile/` | 35 direct / 35 bevestigd | 0 / 0 |
| `/de/kettingzagen/044/ersatzteile/` | 64 direct / 64 bevestigd | 0 / 0 |
| `/de/bosmaaiers/fs-100/ersatzteile/` | 59 direct / 59 bevestigd | 0 / 0 |
| `/de/` dekkingstegel | 2.031 | 0 |
| NL `/kettingzagen/ms-260/onderdelen/` | 252 direct | 252 direct |

De Nederlandse pagina verandert dus niet; de Duitse laag krijgt zijn bewezen
kooplinks terug.

## 3. Juridische configuratie

- `LEGAL_CONTACT_EMAIL=support@snip-life.nl` is door de eigenaar bevestigd, maar
  kan hier niet worden toegepast: de Render-integratie geeft `Unauthorized` en
  de repository mag geen configuratiegeheimen bevatten.
- `LEGAL_POSTAL_ADDRESS`: in de repository staat geen aantoonbaar vestigingsadres.
  Gevonden zijn uitsluitend testfixtures (`KvK 00000000`, `BTW 000000000B01`,
  `test@example.com`, `+31 00 000 0000`, `companyName: 'Snip-life'` in
  `tests/de3_german_launch_readiness.test.js`). Er is dus **geen** adres ingevuld
  en er is niets verzonnen.
- Overige Impressum-velden (`LEGAL_PHONE`, `LEGAL_COMMERCIAL_REGISTER`,
  `LEGAL_VAT_ID`, `LEGAL_RESPONSIBLE_PERSON`) blijven leeg; alleen
  `LEGAL_POSTAL_ADDRESS` en `LEGAL_CONTACT_EMAIL` zijn verplicht volgens
  `LEGAL_MANDATORY_FIELDS`.

Te zetten in Render → de service → Environment:

```
LEGAL_CONTACT_EMAIL=support@snip-life.nl
LEGAL_POSTAL_ADDRESS=<straat, huisnummer, postcode, plaats, land>
```

## 4. Launch-readiness

- `node scripts/de3_launch_readiness.mjs`: **52/53**, één blocker: het juridische
  profiel (`LEGAL_POSTAL_ADDRESS` ontbreekt; e-mail nog niet toegepast).
- `node scripts/de4_production_verification.mjs`: 34/35 vóór deze wijziging; na
  uitrol van deze PR wordt de datastore-controle opnieuw gemeten.
- Canonicals, `noindex, follow` + `x-robots-tag`, 0 `/de/`-URL's in de sitemap,
  geen `alternate` naar DE, decoder- en zoekresultaten noindex: ongewijzigd
  groen.
- `DE_INDEX_APPROVED` blijft **false**. Indexatie wordt pas aangezet nadat het
  adres is aangeleverd, de e-mail is toegepast en de readiness opnieuw 53/53 is.

## 5. Checks

- `node tests/de4_german_production_launch.test.js` — 15/15
- `node tests/de3_german_launch_readiness.test.js` — 22/22
- `node tests/de2_de_activation.test.js` — 14/14
- `node tests/de1_german_market.test.js` — 24/24
- `node scripts/check_affiliate_consistency.mjs` — 0 lekken, consistent
- `node tests/affiliate_quality_gate.test.js` — 7/7
- `npm run test:gate` — 7/7
