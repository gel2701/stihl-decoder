# Phase 107 — Public Parts Coverage Recovery & eBay Production Activation

Datum: 3 december 2026
Repository: `gel2701/stihl-decoder`
Branch: `freebuff/3fdb4101e7141c5c869f7dcf`
Productiebasis: `main` @ `65ad298` (PR #215), geverifieerd via `/api/version`

## 1. Resultaat in het kort

Bestaande, geverifieerde onderdelen zijn daadwerkelijk publiek bereikbaar geworden. De
oorzaak was een fout in de modelresolutie, niet een gebrek aan data.

| Meting | Voor | Na |
| :--- | ---: | ---: |
| Modelpagina's met onderdelen | 457 | **479** |
| Unieke publiek bereikbare onderdelen | 8.296 | **9.120** |
| Nieuwe publieke onderdelen | — | **+824** |
| Verloren publieke onderdelen | — | **0** |
| Herstelde pagina's (0 → onderdelen) | — | **22** |
| Geregressde pagina's | — | **0** |
| ACTIVE-onderdelen met publieke kooproute | 2.893 van 3.418 | **2.976 van 3.418** |
| Amazon-aanbiedingen bereikbaar | 2.726 (NL 1.251 / DE 1.475) | **2.812 (NL 1.293 / DE 1.519)** |
| eBay-aanbiedingen bereikbaar | 7.311 (NL 5.171 / DE 2.140) | **7.418 (NL 5.250 / DE 2.168)** |
| Nieuwe ACTIVE-aanbiedingen | — | **0** |
| Nieuwe eerste kooplinks | — | **0** |
| Marketplace-verzoeken vanuit deze werkruimte | — | **0** |

De cijfers komen uit `reports/phase107_public_coverage.json`, gemeten met de echte
modelonderdelenpagina's (inclusief de configuratieregel van de template) en gekruist met
de bestaande runtime-poort van de ACTIVE-set.

Na het samenvoegen van `main` (PR #216, Affiliate Bulk Matching Engine) op 3 december
geldt als actuele stand: **3.017 van 3.501** ACTIVE-onderdelen met een publieke
kooproute, **2.853** Amazon- en **7.418** eBay-aanbiedingen bereikbaar, 479 pagina's met
onderdelen en 9.120 unieke publieke onderdelen. PR #216 voegde 41 extra bereikbare
ACTIVE-onderdelen toe; die staan buiten de fase-107-telling van de tabel hierboven.

## 2. Oorzaak en correctie

`PartCatalogResolver.resolveCanonicalModelId` vertrouwde de fitment-index en losse
fitmentrijen, terwijl de bron een variant als eigen canoniek ID kan registreren
(`ms_201_t`) en alle bewezen fitments op de basisfamilie opslaat (`ms_201` + `variant_key`).
Daardoor resolveten variantpagina's naar een lege ID en toonden 0 onderdelen.

Aangepast, zonder de poorten of bewijsnormen te wijzigen:

- `resolveCanonicalModelId` herkent een samengestelde variant-ID via de bestaande
  variantregistry (`parts_model_variants.json`) en resolveert naar de basisfamilie die de
  fitments werkelijk bevat.
- `resolveVariantKey` leidt de variant af uit modelnaam, slug of ID.
- `getSectionsForModel`/`getPartsForModel` filteren op die variant en gebruiken de
  exacte-configuratierijen wanneer een variant uitsluitend per configuratie is
  gedocumenteerd (bijv. `TOPHANDLE`).
- De template kiest automatisch de eerste configuratie wanneer de basisweergave leeg is.
- Een expliciete variantquery blijft strikt binnen die variant; de basiscatalogus die al
  op een variantpagina stond blijft staan, zodat geen bewezen onderdeel zijn publieke
  route verliest.
- De pickup body (1123 640 3800) heet niet langer "Brandstoffilter / zuigkop": op
  accu-modellen is het de olie-zuigkop, dus het neutrale label is nu **Zuigkop**.
  Daarmee bevatten de zes ontsloten accu-variantpagina's geen benzineterm meer en zakt
  de trust-audit van 6 naar **0 drive-contextfouten** over 1.089 publieke pagina's.

## 3. Herstelde pagina's (0 → onderdelen)

| Pagina | Onderdelen |
| :--- | ---: |
| `/kettingzagen/ms-201-t/onderdelen/` | 331 rijen / 268 unieke |
| `/kettingzagen/ms-362-c-m/onderdelen/` | 323 |
| `/bosmaaiers/mm-55/onderdelen/` | 238 |
| `/bosmaaiers/mm-56/onderdelen/` | 185 |
| `/doorslijpers/ts-480i/onderdelen/` | 171 |
| `/doorslijpers/ts-500i/onderdelen/` | 171 |
| `/doorslijpers/ts-710/onderdelen/` | 105 |
| `/doorslijpers/ts-910/onderdelen/` | 104 |
| `/kettingzagen/e-180/onderdelen/` | 67 |
| `/kettingzagen/mse-141-c-q/onderdelen/` | 61 |
| `/nevelspuiten/sga-85/onderdelen/` | 59 |
| `/bosmaaiers/rga-140/onderdelen/` | 56 |
| `/kettingzagen/msa-161/onderdelen/` | 49 |
| `/kettingzagen/hta-86/onderdelen/` | 46 |
| `/kettingzagen/hta-66/onderdelen/` | 42 |
| `/heggenscharen/hs-242/onderdelen/` | 19 |
| `/bosmaaiers/fsa-70/onderdelen/` | 11 |
| `/kettingzagen/gta-40/onderdelen/` | 11 |
| `/heggenscharen/hs-202/onderdelen/` | 10 |
| `/kettingzagen/gta-26/onderdelen/` | 7 |
| `/bladblazers/sha-56/onderdelen/` | 5 |
| `/bosmaaiers/bt-311/onderdelen/` | 3 |
| `/bosmaaiers/bt-310/onderdelen/` | 1 |

## 4. MS 201-familie

- `/kettingzagen/ms-201-t/onderdelen/` toont nu **331 rijen / 268 unieke onderdelen**
  (was 0), inclusief 200 exacte `TOPHANDLE`-configuratiedelen en de 131 basisrijen die
  al als bevestigd in de catalogus staan. De pagina is `index, follow` en bevat directe
  Amazon-links (339 met `srihldecoder2-21`, 60 met `srihldecode00-21`).
- `/kettingzagen/ms-201/onderdelen/` blijft **HTTP 404**: er bestaat geen publiek
  modelrecord voor canoniek `ms_201`. De 35 familiedelen die uitsluitend in variant
  `ms_201_c_m` (MS 201 C-M) zitten hebben daardoor nog geen eigen pagina. Er is geen
  modelrecord verzonnen en geen variantcompatibiliteit aangenomen.

## 5. eBay-productie

Bewezen via de bestaande Render Shell-uitvoer van de eigenaar:

```
node scripts/ebay_bulk_pilot_100.mjs --preflight
OAuth token acquired: YES
Browse search: {"success":true,"total":4,"errors":[]}
Campaign: 5339245312 | Marketplace header test OK
```

- DEVELOPMENT: `BLOCKED_NO_CREDENTIALS` (geen clientcredentials in deze werkruimte).
- PRODUCTION: `PREFLIGHT_SUCCESS` — OAuth, Browse API en campagne 5339245312 bevestigd.
- Resterend officieel API-quotum: **niet meetbaar vanuit deze werkruimte**
  (`NOT_MEASURED_FROM_WORKSPACE`); het wordt zichtbaar in de rate-limitheaders
  wanneer productie een 429 retourneert.
- Activatiebatch: **WAITING_FOR_PRODUCTION_EXECUTION**, geen verzoeken gedaan.

Klaargezette batch (bestaande hervatbare runner, 40 GSC-prioriteitsonderdelen van
`ms_362`, zonder bestaande directe kooplink): `output/phase107/batches/queue_50.json`.

Eén exact commando voor de Render Shell:

```
cd /opt/render/project/src && node scripts/phase100_ebay_activation.mjs --input output/phase107/batches/queue_50.json --batch-id queue_50 --out-dir /var/data/phase107 --live
```

Hetzelfde commando hervat na een onderbreking; de ledger bewaart alleen OPEN queries.
Checkpoints en resultaat staan op de persistente schijf
(`/var/data/phase107/batches/queue_50_progress.json` en `..._result.json`). De runner
stopt bij 429 en bewaart eerst; alleen `ACCEPT` wordt ACTIVE en bestaande ACTIVE-offers
worden nooit verwijderd. De offerstore staat op `/var/data/affiliate/ebay_offers.json`
en overleeft daardoor een deploy.

## 6. Amazon, Creators, GSC en analytics

- Amazon Creators API: `BLOCKED_NO_CREDENTIALS`; 4 `AMAZON_CREATORS_*`-variabelen
  ontbreken, 2 van 10 kwalificerende verkopen in 30 dagen, geen definitieve
  Associates-acceptatie of API-registratie. Geen kunstmatige aankopen.
- Google Search Console: `BLOCKED_NO_CREDENTIALS` (exit 2), 0 rijen opgehaald;
  bestaande pijplijn hergebruikt, geen synchronisatie geclaimd.
- Productie-analytics: `NOT_MEASURABLE` (geen geautoriseerde export).

## 7. Validatie

- Stage A: `node scripts/check_affiliate_consistency.mjs` → exit 0 (0 contradicties,
  0 GTIN-fouten, 0 ongeverifieerde ACTIVE-lekken).
- Stage B: `node tests/affiliate_quality_gate.test.js` → 7/7 pass.
- Nieuwe regressiesuite: `node tests/phase107_public_parts_recovery.test.js` → 5/5 pass.
- Gerichte suites: `phase54c_parts_seo`, `phase54b_homepage_parts_ux`,
  `multi_marketplace_buttons`, `phase52c_parts_production_integration`,
  `phase60_1_evidence_recovery`, `phase34_seo_integrity`,
  `phase57a1_affiliate_discovery_evidence`, `phase56p_mb_drive_expansion`,
  `phase56i_wave4_activation`, `phase91_model_recovery_passport` → alle exit 0.
- Lokale productieserver: `ms-201-t`, `ms-200-t`, `ms-362-c-m`, `mse-170-c-bq`,
  `ms-210` → HTTP 200, `index, follow`.
- `git diff --check` schoon.

Invarianten ongewijzigd: 18.480 canonieke onderdelen, 843 indexeerbare
onderdeelpagina's, ACTIVE-set en marketplace-tags. De sitemap groeit mee met de 22
herstelde onderdelenpagina's; dat is de expliciet toegestane aanvullende publicatie
van correcte onderdelenpagina's.

## 8. Restpunten

1. eBay-batch uitvoeren vanuit de Render Shell met het commando hierboven; daarna
   resultaat en resterend quotum uit de checkpoint/rate-limitheaders verwerken.
2. `/kettingzagen/ms-201/onderdelen/` (404) en de 35 C-M-delen vereisen een nieuw
   geverifieerd modelrecord voor `ms_201`/`ms_201_c_m`; zonder dat record geen
   publieke pagina publiceren.
3. GSC-sync en een geautoriseerde analytics-export blijven nodig voor
   productieverkeerscijfers; zonder die bronnen blijven die `NOT_MEASURED`.
