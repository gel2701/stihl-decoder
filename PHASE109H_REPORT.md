# Fase 109H — Productie-activatie en groei naar 7.500

Gemeten op 13 december 2026. Alle productiecijfers komen uit de echte persistente
store van de live service (`/var/data`), gelezen via
`/api/database-monitor/buyable-parts.json`. De batchcijfers komen uit drie runs met
de echte eBay-API.

## 1. Productiestatus bij de start

| Gegeven | Waarde |
|---|---|
| Productiecommit bij start | `aa2b613` (gedeployed 02:30 UTC) |
| Unieke onderdelen met directe kooplink (NL) | 7.485 |
| Waarvan ook Duitsland | 3.074 |
| Actieve eBay-aanbiedingen | 12.634 |
| Actief getoonde Amazon-aanbiedingen | 3.446 |
| eBay Browse-quota | 1.470 van 5.000 over, reset 08:00 UTC |
| Lopende 109-batch | geen |

De productie liep al verder dan 109G: latere fasen (#333, #335, #340, #343) hadden
de store al naar 7.485 gebracht. De 6.583 uit het 109G-rapport was de stand van
10 december.

## 2. De 193 gemeten links, stuk voor stuk vergeleken

Elke aanbieding is vergeleken met de productiestand en met de volledige
bewijsrecord in de runstore. Uitkomst:

| Uitkomst | Aantal |
|---|---:|
| `ALREADY_ACTIVE` — onderdeel al direct koopbaar in productie | 165 |
| `READY_TO_ACTIVATE` — bewijs intact, onderdeel nog niet koopbaar | 28 |
| `NEEDS_EVIDENCE` | 0 |
| `REJECTED` | 0 |

Bij de eerste vergelijking (02:30) was één onderdeel nog `NEEDS_EVIDENCE`
(`63781627900`): de record stond niet in de runstore. Batch 2 vond die listing
opnieuw en schreef het bewijs, waarna ook dat onderdeel door de poort kwam.

Er is niets overschreven en niets teruggedraaid: de import is add-only en een
tweede run voegt nul records toe.

## 3. Productieactivatie

De 28 records zijn door de bestaande poort gegaan (`toCanonicalEbayOffer`:
`ACCEPT`, actief matchtype, bevestigde levering, exact campagne-id) en daarna in
het gecommitte archief geschreven. De bestaande boot-reconciliatie publiceert dat
archief bij elke deploy naar `/var/data`, add-only en met dezelfde poort.

| Controle | Uitkomst |
|---|---|
| Archief ACTIVE voor → na | 10.221 → 10.249 |
| Door de poort geweigerd | 0 |
| Conflicten | 0 |
| Na schrijven geverifieerd | ja |

Na de deploy (`84ffaad`, live 03:06 UTC):

- Alle 28 onderdelen staan in de productiestand: 28 van 28.
- Marktplaats klopt per onderdeel: 25 × `ebay.nl`, 3 × `ebay.de`.
- Onderdeelpagina's tonen de link in het blok "Direct bestellen" met
  `rel="sponsored nofollow noopener"`, `data-marketplace="ebay.nl"` en
  `campid=5339245312` (NL-rotatie `1346-53482-19255-0`, DE-rotatie
  `707-53477-19255-0`).
- Voorbeeld: `/onderdeelnummer/61707803700/` toont
  `https://www.ebay.nl/itm/336815828358?...&campid=5339245312`.

## 4. Verdere batches

Drie batches met de bestaande engine, vaste limieten en de 500-calls reserve.

| Batch | Calls | Nieuwe links | NL / DE | Stopreden |
|---|---:|---:|---|---|
| `p109h_live_01` | 300 | 107 | 91 / 16 | callbudget |
| `p109h_live_02` | 268 | 73 | 60 / 13 | werk lijst leeg |
| `p109h_live_03` | 100 | 0 | 0 / 0 | `QUOTA_SAFETY_MARGIN_REACHED` |
| **Totaal** | **667** | **180** | **151 / 29** | |

- 27 nieuwe links per 100 calls in de eerste twee batches.
- 4,2 nieuwe unieke productie-onderdelen per 100 calls: de meeste vondsten waren
  al koopbaar, omdat de productie verder is dan het archief.
- Quota na batch 2: 810 over. Batch 3 stopte bewust voordat de reserve van 500
  werd aangeraakt.
- Quotumherstel is 08:00 UTC; daarna kan dezelfde opdracht verder.

## 5. Waarom 109G in een archiefkopie schreef

`resolveStorageRoot()` kiest achtereenvolgens `AFFILIATE_DATA_DIR`,
`RENDER_DISK_PATH`, `/var/data` en anders `data/`. In de meetomgeving bestaat
`/var/data` niet, dus schreef 109G naar een kopie. De enige bestaande
publicatieroute naar de persistente store leest het gecommitte archief. Die
schakel ontbrak.

Die schakel is nu expliciet: `--mode reconcile_measured` met verplichte
`--production-snapshot` en `--source-store`. Zonder die twee weigert de mode. De
mode schrijft nooit naar de persistente store zelf.

## 6. Bestaande infrastructuur

- Amazon.nl en Amazon.de: geen wijziging; de DE-bewijsverversing blijft een eigen
  operationele opdracht.
- eBay.nl en eBay.de: dezelfde poort, dezelfde campagne-id's, dezelfde
  marktplaatscontrole.
- DE- en NL-indexatie: geen wijziging.
- `npm run test:gate` groen; 9 nieuwe tests voor de import; 75 van 76 Phase 109
  tests groen. De ene fout is de geheugentest van 109A en faalt ook op schone
  `origin/main`.

## 7. Resultaat

| Doel | Waarde |
|---|---|
| Productiebaseline | 7.485 |
| Al ACTIVE van de 193 | 165 |
| Nieuw geactiveerd uit de 193 | 28 |
| Aanvullend bewijs nodig | 0 |
| Nieuwe eBay-links uit batches | 180 |
| Nieuwe unieke koopbare onderdelen | +28 |
| **Totaal unieke koopbare onderdelen** | **7.531** |
| Afstand tot 7.500 | 0 (31 boven) |
| NL / DE na deploy | 7.531 / 3.239 |
| API-calls | 667 |
| Runner | geen autonome run gestart; batches met vaste limieten |

Meetartefact: `output/phase109h/PHASE109H_MEASURED_RUN.json`.
Importbewijs per aanbieding: `output/phase109h/PHASE109H_IMPORT_RECEIPT.json`.
