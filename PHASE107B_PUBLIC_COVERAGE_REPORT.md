# Phase 107B — Publieke koopdekking & eBay-productieactivering

Datum: 3 december 2026
Repository: `gel2701/stihl-decoder`
Branch: `freebuff/phase107b-coverage`
Productiebasis: `main` @ `df31459` (PR #217)

## 1. Productiecontrole PR #217

PR #217 is gemerged als `df31459fcbe08bf9588fca49ac06e2f829c2e612` en draait in productie.

| Controle | Bewijs |
| :--- | :--- |
| Render-deployment | `https://www.stihldecoder.nl/api/version` → `commit: df31459…`, `branch: main`, `environment: production`, `deployed_at: 2026-12-03T22:18:33.069Z` |
| Database | `connected: true`, `persistent: true`, `schema_version: 3`, `analytics_schema_ready: true` |
| Herstelde variantpagina's | alle 22 paden uit fase 107 → **HTTP 200**, `index, follow` |
| Ongewijzigd | `/kettingzagen/ms-201/onderdelen/` → **HTTP 404**, `noindex, follow` (geen publiek modelrecord; niet verzonnen) |

Gecontroleerde paden (productie, 3 december 2026): `ms-201-t`, `ms-362-c-m`, `mm-55`,
`mm-56`, `ts-480i`, `ts-500i`, `ts-710`, `ts-910`, `e-180`, `mse-141-c-q`, `sga-85`,
`rga-140`, `msa-161`, `hta-86`, `hta-66`, `hs-242`, `fsa-70`, `gta-40`, `hs-202`,
`gta-26`, `sha-56`, `bt-311`, `bt-310` — allen `200` + `index, follow`.

Er was geen deploymentfout te herstellen.

## 2. Herberekening ACTIVE-kooproutes (actuele `main`)

Gemeten met de echte templatefuncties (`PartCatalogResolver` +
`ModelPartsPageTemplate`) en gekruist met de runtime-poort van de ACTIVE-set
(`VerifiedOfferRegistry` + `EBAY` `status: ACTIVE`):

| KPI | Waarde |
| :--- | ---: |
| ACTIVE-onderdelen | **3.501** |
| Publiek bereikbaar — canonieke paginaweergave | **3.017** |
| Publiek bereikbaar — inclusief de gelinkte configuratiestanden (`?config=`) | **3.194** |
| Ontbrekend na die correcte meting | **307** |

De 177 extra bereikbare onderdelen zijn geen nieuwe activatie: de site toonde ze al
in de configuratietab die de modelpagina zelf linkt (`?config=…`, HTTP 200,
`index, follow`, canonical naar de modelpagina). De eerdere fase-107-telling keek
alleen naar de standaardweergave en telde die bestaande kooproutes dus niet mee.
Dat is een meetcorrectie, geen poortversoepeling: er is niets geactiveerd en geen
bewijsnorm verlaagd.

## 3. Classificatie van de 307 ontbrekende ACTIVE-onderdelen

`reports/phase107b_missing_public_routes.json` (script
`scripts/phase107b_missing_public_routes.mjs`) verdeelt ieder ontbrekend onderdeel
naar aantoonbare oorzaak:

| Oorzaak | Aantal | Bewijs/status |
| :--- | ---: | :--- |
| Ontbrekend modelrecord | 118 | fitments staan uitsluitend op modellen zonder publiek modelrecord (maaikoppen `mowing_head_*`, `hel_*`, `se_*`, `rm_2_2`, `ts_08`); geen record verzonnen |
| Geen fitmentrijen | 100 | onderdeel bestaat in de catalogus, maar heeft geen bewezen fitment; geen compatibiliteit aangenomen |
| Variant zonder publieke pagina | 1 | `11451404400` staat alleen op variant `t` + configuratie `TOPHANDLE`; de enige pagina is de TC-M-pagina, dus geen publicatie |
| **Totaal** | **219** | |

De resterende 88 ontbrekende onderdelen zijn in deze fase opgelost (paragraaf 4).

## 4. Herstel: geverifieerde uitvoeringen op modelpagina's

De 88 resterende ACTIVE-onderdelen waren geregistreerd voor een andere uitvoering
(variant) van dezelfde machinefamilie, terwijl de pagina alleen de basisuitvoering
toonde. Bijvoorbeeld: `ms_180` + variant `2_mix` (MS 180 2-MIX), `br_800` + `c_e`
(BR 800 C-E), `hs_81` + `t`/`tc_e`, `ms_210` + `c_be`.

Opgelost met bestaande, geverifieerde gegevens:

- `PartCatalogResolver.getVerifiedVariantsForModel()` leest de bestaande
  variantregistry (`data/parts_model_variants.json`) en geeft uitsluitend
  uitvoeringen terug met een geregistreerde `variant_name` én bewezen
  variantfitments.
- De modelpagina toont die uitvoeringen als tab (`?variant=<key>`), naast de
  bestaande configuratietabs. Elke tab toont strikt de fitments van die uitvoering
  (`getSectionsForModel(model, variantKey)`), met de geregistreerde naam en de
  waarschuwing dat de bezoeker het typeplaatje/serienummer moet controleren.
- De uitvoeringsweergave is HTTP 200, `index, follow`, canonical naar de
  modelpagina, en bevat dezelfde koopknoppen als de rest van de pagina.
- Geen variant wordt afgeleid uit een slug of modelnaam; zonder registryvermelding
  verschijnt er geen tab (`mm-55` blijft ongewijzigd).

Effect: **93 modelpagina's** krijgen uitvoeringentabs, samen **130 nieuwe
variant-URL's**; **88 ACTIVE-onderdelen** (63 Amazon, 27 eBay, 2 met beide) worden
daadwerkelijk bereikbaar.

## 5. Uitkomst

| KPI | Voor | Na | Verschil |
| :--- | ---: | ---: | ---: |
| Unieke publiek bereikbare onderdelen (canonieke weergave) | 9.120 | 9.120 | 0 |
| Modelpagina's met onderdelen (canonieke weergave) | 479 | 479 | 0 |
| ACTIVE-onderdelen met publieke kooproute (canonieke weergave) | 3.017 | 3.017 | 0 |
| ACTIVE-onderdelen met publieke kooproute (incl. gelinkte tabs) | 3.194 | **3.282** | **+88** |
| ACTIVE-onderdelen zonder publieke kooproute | 307 | **219** | **−88** |
| Waarvan ontbrekend modelrecord | 118 | 118 | 0 |
| Waarvan geen bewezen fitment | 100 | 100 | 0 |
| Waarvan variant zonder publieke pagina | 89 | 1 | −88 |
| Nieuwe eerste kooplinks | — | **0** | 0 |
| Nieuwe ACTIVE-aanbiedingen | — | **0** | 0 |

De groepen zijn niet dubbel geteld: de 88 zijn onderdelen die voor deze fase geen
enkele publieke route hadden en nu via precies één gelinkte uitvoeringentab
bereikbaar zijn. Er zijn geen bestaande ACTIVE-aanbiedingen of publieke
onderdeelpagina's verloren (meting: 0 verloren onderdelen, 0 regressies).

De kolom **Na** is de gemeten waarde van deze branch (de echte template- en
resolvercode op de actuele `main`). Productie draait op `df31459`, dus de 88
nieuwe routes zijn pas live nadat deze PR is gemerged en Render opnieuw heeft
uitgerold; tot dan blijft productie op 3.194 van 3.501 staan.

## 6. eBay-productie: status

De voorbereide batch (`output/phase107/batches/queue_50.json`, 40 GSC-prioriteits-
onderdelen van `ms_362` zonder bestaande directe kooplink) is **niet** uitgevoerd.

- Preflight in deze werkruimte: `ABORT: EBAY_EPN_CAMPAIGN_ID must be 5339245312,
  got ""` → `DEVELOPMENT: BLOCKED_NO_CREDENTIALS`, 0 marketplace-verzoeken.
- Productiecredentials, OAuth en de campagne zijn eerder wél bevestigd via de
  Render Shell (`OAuth token acquired: YES`, Browse API `success: true`, campagne
  `5339245312`), maar de uitvoering hoort in diezelfde productieshell te gebeuren.
- Het resterende API-quotum is vanuit deze werkruimte niet meetbaar
  (`NOT_MEASURED_FROM_WORKSPACE`); de runner stopt en bewaart bij 429.
- Ongewijzigd commando voor de Render Shell:

```
cd /opt/render/project/src && node scripts/phase100_ebay_activation.mjs --input output/phase107/batches/queue_50.json --batch-id queue_50 --out-dir /var/data/phase107 --live
```

Status: `WAITING_FOR_PRODUCTION_EXECUTION`. Geen quotum omzeild, geen
kunstmatige aankopen, geen gestimuleerde klikken.

## 7. Amazon Creators en Google Search Console

- Amazon Creators API: `BLOCKED_NO_CREDENTIALS` — 4 `AMAZON_CREATORS_*`-variabelen
  ontbreken, 2 van 10 kwalificerende verkopen in 30 dagen, geen bevestigde
  Associates-acceptatie of API-registratie. Ongewijzigd.
- Google Search Console: `BLOCKED_NO_CREDENTIALS` (exit 2), 0 rijen opgehaald; geen
  synchronisatie geclaimd.
- Productie-analytics: `NOT_MEASURABLE` (geen geautoriseerde export).

## 8. Validatie

| Check | Resultaat |
| :--- | :--- |
| `tests/phase107b_public_variant_parts.test.js` | 5/5 pass |
| `tests/phase107_public_parts_recovery.test.js` | 5/5 pass |
| Stage A `scripts/check_affiliate_consistency.mjs` | exit 0 |
| Stage B `tests/affiliate_quality_gate.test.js` | 7/7 pass |
| Trust-audit `scripts/audit_public_trust_claims.mjs` | 1.089 pagina's, 12.568 interne bestemmingen, 0 gebroken links, 0 claim-/CTA-fouten (met 3 GB heap; de 2 GB standaardheap van deze sandbox aborteert) |
| `npm test` (node-contract-tests) | 162 van 162 suites geslaagd, 0 mislukt |
| Browser-e2e `npx playwright test` | **niet lokaal uitvoerbaar**: Chromium start niet (`libglib-2.0.so.0` ontbreekt in deze sandbox en systeempakketten installeren is geblokkeerd). De workflow `browser-e2e` in CI voert deze suite uit |
| `git diff --check` | schoon |

Invarianten ongewijzigd: 18.480 canonieke onderdelen, 843 indexeerbare
onderdeelpagina's, ACTIVE-set en marketplace-tags. De sitemap bevat geen
query-URL's, dus sitemap en canonical-URL's blijven gelijk.

## 9. Restpunten

1. eBay-batch uitvoeren vanuit de Render Shell met het commando in paragraaf 6 en
   daarna checkpoint/resultaat en resterend quotum verwerken.
2. 118 ACTIVE-onderdelen vereisen een nieuw geverifieerd modelrecord (maaikoppen en
   overige accessoires) voordat een publieke pagina mogelijk is.
3. 100 ACTIVE-onderdelen vereisen bewezen fitmentgegevens; zonder die bron geen
   compatibiliteitsclaim.
4. `11451404400` vereist een publiek modelrecord voor MS 201 T of een bewezen
   variantfitment op de bestaande pagina.
5. GSC-synchronisatie en een geautoriseerde analytics-export blijven nodig voor
   productieverkeerscijfers.
