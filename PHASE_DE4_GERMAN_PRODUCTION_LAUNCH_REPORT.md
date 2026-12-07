# Phase DE-4 — Duitse productielancering

Datum: 2026-12-06
Branch: `feat/de-4-german-production-launch`
Voortbouwend op: PR #233 (`2f0553e`, DE-3)

## Samenvatting

De Duitse site is technisch klaar voor publieke indexatie, maar **gaat niet
live met indexatie**: de twee verplichte § 5 DDG-gegevens ontbreken nog en de
productie-datastore bevat geen Duitse verzendbewijzen. De indexatiegate blijft
daarom dicht (`DE_INDEX_APPROVED` niet gezet) en de Duitse pagina's blijven
`noindex, follow`.

Twee productiefouten zijn in deze fase gevonden en gerepareerd:

1. **Onjuiste dekking op de Duitse homepage.** De tegels "Kauflinks mit
   Liefernachweis nach Deutschland" (2.031) en de bijbehorende claim werden
   berekend uit de store in de repository, niet uit de store die de server
   werkelijk uitlevert. Productie toont daardoor 2.031 bevestigde kooplinks
   terwijl elke pilotpagina 0 bevestigde en 0 directe aanbiedingen serveert.
   De dekking leest nu de runtime-store (`AFFILIATE_DATA_DIR` /
   `EBAY_OFFER_STORE_PATH` / `RENDER_DISK_PATH` / `/var/data`), met de
   repository-store als fallback. Op een host zonder Duitse bewijzen toont de
   pagina nu 0 plus de eerlijke melding dat er nog geen Liefernachweis is.
2. **Cookievenster op mobiel.** De consentmelding besloeg op een telefoon meer
   dan de helft van het scherm (#modal-hoogte 500px op 844px). Het venster is
   nu gecapt op `45vh` met interne scroll, zodat de pagina zichtbaar blijft.

## 1. Juridische gegevens

Onderzocht: `README.md`, `docs/`, `src/legal/*`, `data/company*`,
`data/*legal*`, `.env.example`, de NL- en DE-rechtspagina's, en de
productiepagina's `/impressum/`, `/de/impressum/`, `/de/rechtliches/`.

Aantoonbaar aanwezig in de repository:

- Alleen testfixtures: `KvK 00000000`, `BTW 000000000B01`, `test@example.com`,
  `+31 00 000 0000`. Deze zijn expliciet als fixture gemarkeerd en dus niet
  bruikbaar als bedrijfsgegeven.
- `LEGAL_MANDATORY_FIELDS = ['address', 'email']` in
  `src/legal/germanLegalProfile.js`.
- Productie toont geen enkel bedrijfsgegeven: de Impressum-pagina's renderen
  de placeholders uit dezelfde lege omgevingsvariabelen.

Er is dus **geen** aantoonbaar correcte bron voor de bedrijfsgegevens. Er zijn
geen gegevens verzonnen en er is niets in de repository geplaatst.

### Wat de eigenaar moet aanleveren (verplicht)

| Variabele | Gegeven | Status |
| --- | --- | --- |
| `LEGAL_POSTAL_ADDRESS` | Ladungsfähige Postanschrift (straat, huisnummer, postcode, plaats, land) | **ontbreekt** |
| `LEGAL_CONTACT_EMAIL` | Contact-e-mailadres voor bezoekers | **ontbreekt** |

### Aanbevolen (niet verplicht volgens `LEGAL_MANDATORY_FIELDS`, wel gebruikelijk in een Impressum)

`LEGAL_PHONE`, `LEGAL_COMMERCIAL_REGISTER` (Handelsregister + nummer),
`LEGAL_VAT_ID` (USt-IdNr.), `LEGAL_RESPONSIBLE_PERSON` (naam verantwoordelijke).

Deze horen in de veilige productieconfiguratie (Render → Environment), niet in
de repository. Zodra `LEGAL_POSTAL_ADDRESS` en `LEGAL_CONTACT_EMAIL` zijn gezet,
kan de gate opnieuw worden beoordeeld.

## 2. Productiecontrole

`node scripts/de4_production_verification.mjs` — **34/35 controles geslaagd**
tegen `https://www.stihldecoder.nl`.

| Controle | Uitkomst |
| --- | --- |
| Uitrol DE-1/DE-2/DE-2B/DE-3 (5 DE-routes) | 200 |
| `x-robots-tag` op DE-routes | `noindex, follow` |
| DE-URL's in sitemap | 0 van 1.868 |
| `robots.txt` | staat `/de/` niet in de weg |
| `<link rel="alternate">` naar DE | 0 (correct zolang de gate dicht is) |
| eBay.de-rotatie (`707-53477-19255-0`) en campagne (`5339245312`) | correct op alle 24 pilotpagina's |
| Amazon.de-tag (`srihldecode00-21`) | correct |
| NL-onderdelenpagina | 253 directe aanbiedingsgroepen, NL-tag en NL-rotatie ongewijzigd |
| **Duitse verzendbewijzen in productie** | **0 bevestigd, 0 directe groepen, 5.871 onbevestigde zoekmeldingen** |

Repository-store (bron van waarheid): 7.894 aanbiedingen — 5.619 `EBAY_NL`,
2.275 `EBAY_DE`; **2.031 met `ships_to_de === true` + `shipping_evidence_de`**,
verdeeld over **908 onderdelen**; `updated_at 2026-12-05T23:10:06Z`.

De productie-onderdelenpagina's tonen dus uitsluitend onbevestigde zoeklinks.
Dat is veilig (niets wordt als bevestigd gepresenteerd), maar het betekent dat
de Duitse lancering nog geen enkele directe kooplink serveert.

### Reparatie

`scripts/de4_datastore_sync.mjs` repareert dit op de productiehost:

```bash
node scripts/de4_datastore_sync.mjs            # dry run, toont aantallen
node scripts/de4_datastore_sync.mjs --apply    # schrijft met backup + atomaire write
```

Eigenschappen: voegt alleen Duitse bewijsvelden toe, verwijdert nooit een
aanbieding, overschrijft geen prijs/URL/productidentiteit van productie, laat
al bevestigde aanbiedingen ongemoeid, maakt een `.bak-<tijdstip>` backup en
schrijft atomair. End-to-end getest op een store zonder DE-bewijs: na `--apply`
toont `/de/` weer 2.031 en `/de/kettingzagen/ms-260/ersatzteile/` 69 directe
groepen met 69 bevestigde leveringsregels.

Vanuit deze omgeving is `--apply` op productie niet mogelijk: `/var/data`
bestaat hier niet en de Render-integratie geeft `Unauthorized`. De eigenaar
moet het commando op de productiehost draaien (of de deploy-pipeline dit laten
doen) en daarna `node scripts/de4_production_verification.mjs` herhalen.

## 3. Browsercontrole (desktop en mobiel)

Uitgevoerd in een echte browser tegen productie.

- Desktop 1440×900: `/de/` → Modellsuche → zoekterm `MS 260` →
  `/de/modelle/?q=MS+260` → `/de/kettingzagen/ms-260/` (titel "STIHL MS 260:
  Technische Daten & Ersatzteile") → `/de/kettingzagen/ms-260/ersatzteile/`.
- Mobiel 390×844: dezelfde route; geen horizontale overflow
  (`scrollWidth - innerWidth = -8`).
- Kooplink op de onderdelenpagina: 584 marktplaatlinks, hosts `ebay.de` en
  `amazon.de`; eerste eBay-link resolveert `301 → https://www.ebay.de/...`
  met `mkrid=707-53477-19255-0&campid=5339245312`, HTTP 200. Amazon.de
  resolveert `301 → www.amazon.de/...&tag=srihldecode00-21` (curl krijgt
  daarna 503 van de botwand van Amazon; dat is geen fout in de site).
- Bezoekers bereiken dus de juiste Duitse marktplaats met de juiste
  partnerparameters. Verzending naar Duitsland is op deze pagina's **niet**
  bevestigd en wordt ook zo gemeld ("Lieferung nach Deutschland nicht
  bestätigt").

Screenshots: `artifacts/de4-home-desktop.png`,
`artifacts/de4-model-desktop.png`, `artifacts/de4-parts-desktop.png`,
`artifacts/de4-parts-mobile.png`, `artifacts/de4-home-mobile.png`.

## 4. SEO-publicatie en readiness

`node scripts/de3_launch_readiness.mjs`: **52/53**, één open blocker
(juridisch profiel). `DE_INDEX_APPROVED` is niet gezet.

- Canonical: elke DE-pagina verwijst naar zichzelf op `www.stihldecoder.nl`.
- Hreflang: geen `alternate` naar DE zolang de gate dicht is (bewust).
- Sitemap: 1.868 URL's, 0 DE-URL's.
- Robots: `noindex, follow` in de meta-tag én `x-robots-tag`.
- Gestructureerde gegevens: `WebSite`/`BreadcrumbList` zonder
  `SearchAction` naar noindex-resultaten.
- NL-regressies: geen; NL-sitemap, NL-tag, NL-rotatie en 253 directe
  aanbiedingen op de NL-onderdelenpagina ongewijzigd.

De gate gaat pas open als beide verplichte juridische gegevens zijn gezet en
de productie-datastore is gesynchroniseerd; daarna moeten de 53 punten in de
productieconfiguratie opnieuw groen zijn.

## 5. Amazon.de

Amazon blijft buiten de lancering en blokkeert die niet. De 1.833 kandidaten
blijven `NEEDS_EVIDENCE`; zonder `AMAZON_CREATORS_CLIENT_ID`,
`AMAZON_CREATORS_CLIENT_SECRET`, `AMAZON_CREATORS_CREDENTIAL_VERSION=3.2` en
`AMAZON_CREATORS_PARTNER_TAG_DE` wordt geen enkele Amazon-aanbieding
geactiveerd. De activatierunner (`tests/phase67_creators_transport.test.js`,
PASS) blijft voorbereid.

## 6. Oplevering

| Gegeven | Waarde |
| --- | --- |
| Productie-uitrolstatus | DE-1/DE-2/DE-2B/DE-3 actief (5 routes 200, juiste parameters) |
| Readinessscore | 52/53 (1 blocker: juridisch profiel) |
| Duitse indexatiestatus | **dicht** — `noindex, follow`, 0 DE-URL's in sitemap |
| Duitse ACTIVE-links in productie | 0 bevestigd (2.031 in de repository-store, klaar om te synchroniseren) |
| Onderdelen met Duitse kooplink | 0 in productie / 908 in de repository |
| NL-functionaliteit | intact (253 directe groepen, NL-tag en NL-rotatie) |
| Resterende blockers | `LEGAL_POSTAL_ADDRESS`, `LEGAL_CONTACT_EMAIL`, productie-datastore-sync |

### Checks

- `node scripts/de4_production_verification.mjs` — 34/35 (1 blocker)
- `node scripts/de3_launch_readiness.mjs` — 52/53 (1 blocker)
- `node tests/de4_german_production_launch.test.js` — 12/12
- `node tests/de3_german_launch_readiness.test.js` — 22/22
- `node scripts/check_affiliate_consistency.mjs` — clean
- `node tests/affiliate_quality_gate.test.js` — PASS
- `npm run test:gate` — PASS
