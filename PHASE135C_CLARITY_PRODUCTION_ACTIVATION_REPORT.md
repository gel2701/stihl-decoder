# Fase 135C — Microsoft Clarity Production Activation

Datum: 22 december 2026 (UTC)  
Repository: `gel2701/stihl-decoder`  
PR: `#475`  
Branch: `clarity/production-data-export-20261222`  
Clarity-project: `zc7idfdot7`  
Render-service: `srv-da5uet6417fc738nsh0g`  
Productie-URL: `https://www.stihldecoder.nl`

Status: **voltooid**. PR #475 is na 10/10 groene CI veilig squash-gemerged, Render draait de nieuwe commit, de officiële Microsoft Clarity Data Export API is succesvol benaderd en `/api/database-monitor/clarity-summary.json` geeft HTTP 200 met status `READY` en echte geaggregeerde Clarity-cijfers.

---

## A. Oorzaak en oplossing van de CI-blokkade

**Vastgestelde blokkade**

- Eerdere CI-run `51165906492` op head `fac5872e` was op vijf van de zes contractshards groen; `quality-gate`, `trust-audit` en `browser-e2e` waren groen.
- Contractshard 5/6 faalde in `tests/phase52a_parts_harvester.test.js`, subtest `Phase 52A-R5 - Test 35: Official Claim Validator & Negative Tests`, met de melding `Official evidence validation failed with 14 errors`.
- De meldingen betroffen officiële STIHL-broninhoud (o.a. Service Kit 49) en niet de Clarity-code.

**Onderzoek**

- De PR-branch raakte geen harvester, validator of bewijsdata aan. De Clarity-wijzigingen zitten in `src/analytics/ClarityExportClient.js`, `server.js`, `tests/clarity_data_export.test.js`, `tests/run_current_production_tests.js`, `docs/CLARITY_DATA_EXPORT_INTEGRATION.md` en `docs/AGENT_COORDINATION.md`.
- Dezelfde harvester- en validatorcode was op `main` groen: CI-run `51174176683` op `0d6a7192` om 21:26Z was 10/10 groen, inclusief shard 5.
- Gerichte lokale herproductie van `phase52a_parts_harvester.test.js` met een schone cache en live STIHL-fetch slaagde: 6 verified / 15 demoted, 0 errors. De officiële bewijscontroles zijn niet versoepeld.
- De fout is daarmee een tijdelijke externe STIHL-bron-/fetchafwijking op het moment van de eerdere run, geen reproduceerbaar codeprobleem in de Clarity-wijziging. De volledige 14 foutregels van de oude joblog waren niet opnieuw beschikbaar; de shardsamenvatting en foutmelding bevestigen de fase52a-fout.

**Oplossing en bewijs**

- De branch is gesynchroniseerd met de nieuwste `main` (`bb0bc23a`, inclusief Fase 135 UX #478/#479), met behoud van beide partijen in `docs/AGENT_COORDINATION.md`.
- Nieuwe CI-run `51186780939` op head `8b0e1fb1e5b2e60628cc94648974ef8a54ea3312` is **10/10 groen**, inclusief contractshard 5/6 en `phase52a_parts_harvester.test.js` Test 35.
- Er zijn geen tests overgeslagen, geen bewijscontroles uitgeschakeld en geen bronconflicten als geldig geaccepteerd.

## B. PR #475, definitieve commit en CI-resultaten

| Onderdeel | Waarde |
|---|---|
| PR | `#475` — Clarity: secure daily aggregate data export on existing Render service |
| Branch | `clarity/production-data-export-20261222` |
| Head vóór merge | `8b0e1fb1e5b2e60628cc94648974ef8a54ea3312` |
| Squash-commit op `main` | `cfb18e418b0cccad92997bf3386f056ec863418e` |
| CI-run | `51186780939` — `completed` / `success` |
| Verplichte checks | 10/10 groen: `quality-gate`, 6× `node-contract-shard`, `node-contract-tests`, `trust-audit`, `browser-e2e` |

**Wijzigingen in PR #475**

- `src/analytics/ClarityExportClient.js`: echte Data Export API-velden, fail-closed route-/padnormalisatie, 14 rolling snapshots, dagquota, retry, in-process lock, faal-dichte state-writes, veilige `site_comparison`.
- `server.js`: bestaande schedulerregistratie en route `GET /api/database-monitor/clarity-summary.json`, met `site_comparison` op basis van bestaande telemetrie en GSC-samenvatting.
- `tests/clarity_data_export.test.js`: 14 gerichte tests voor echte API-shapes, ontbrekende metrieken, privacy in pad en query, statussen, retries, retentie, dubbele runs, state-write-fouten en vergelijking.
- `tests/run_current_production_tests.js`: bestaande registratie van de Clarity-test behouden na synchronisatie met `main`.
- `docs/CLARITY_DATA_EXPORT_INTEGRATION.md` en `docs/AGENT_COORDINATION.md`: bijgewerkt met echte API-velden, privacyregels, statussen en dagelijkse werking.

**Lokale controles vóór merge**

- `node --check src/analytics/ClarityExportClient.js server.js`: groen.
- `node tests/clarity_data_export.test.js`: 14 pass / 0 fail.
- `npm run test:gate`: 7/7 groen.
- `node tests/critical_api_contracts.test.js`: alle contracten groen.
- `git diff --check`: groen.
- Beide Codex-reviewpunten (P2: whitelist echte API-velden en faal-dicht op persistentie fouten) zijn verholpen.

**Releaseprotocol**

- Alleen de releasecoördinator heeft de squash-merge uitgevoerd, met de exacte head-SHA als voorwaarde.
- Branch protection, verplichte checks en trust-audit zijn niet aangepast.
- Geen frontend-, koopknop-, Amazon- of eBay-wijzigingen; geen affiliatelinks geopend tijdens tests.

## C. Render-deployment en status

- Render heeft `main` automatisch gedeployed na de squash-merge.
- `/api/version` vóór deploy: `bb0bc23a00fb1545f621cad717970337a139ff9d`.
- `/api/version` na deploy (waargenomen 22:36:37Z):

```json
{
  "commit": "cfb18e418b0cccad92997bf3386f056ec863418e",
  "environment": "production",
  "database": {
    "connected": true,
    "persistent": true,
    "path_type": "persistent_disk",
    "analytics_schema_ready": true,
    "schema_version": 4,
    "last_error": null
  }
}
```

- Bestaande website na deploy: `/`, `/de/`, `/database-monitor/`, `/sitemap.xml` en `/onderdeelnummer/11231201612/` geven HTTP 200.
- De Render-beheerintegratie gaf in deze omgeving `Unauthorized`; de deploy en productieversie zijn daarom rechtstreeks via `/api/version` en de publieke productie-endpoints gecontroleerd.
- Bewijs: `output/phase135c/version-live.json`.

## D. Resultaat van de echte Microsoft Clarity API-test

- Gebruikt endpoint: officiële Data Export API `https://www.clarity.ms/export-data/api/v1/project-live-insights` met een Bearer-token uit de bestaande Render-omgevingsvariabele `CLARITY_API_TOKEN`.
- Geen nieuw token gevraagd; het token is niet getoond, niet gelogd en niet in de repository of rapportage opgenomen.
- Eerste automatische sync na de deploy: **22:36:35.852Z**.
- Endpoint `GET /api/database-monitor/clarity-summary.json`: **HTTP 200**, `content-type: application/json; charset=UTF-8`, `cache-control: public, max-age=300`, `x-robots-tag: noindex, nofollow`, `x-content-type-options: nosniff`.
- Status: **`READY`**, `last_error_code: null`, `data_state: MEASURED`.
- De echte API-aanroep leverde alle 9 verwachte metriekgroepen: `DeadClickCount`, `ExcessiveScroll`, `RageClickCount`, `QuickbackClick`, `ScriptErrorCount`, `ErrorClickCount`, `ScrollDepth`, `Traffic`, `EngagementTime`.
- `overview_metrics_not_returned: []`; geen ontbrekende metriek als nul gepresenteerd.
- Meetvenster: `rolling_previous_72_hours_utc`, `window_hours: 72`, `overlapping_windows: true`.
- `READY` is pas gezet na deze geslaagde echte API-aanroep met gevalideerde gegevens; de aanwezigheid van het token alleen is niet als bewijs gebruikt.
- Bewijs: `output/phase135c/clarity-summary-live.json` en `output/phase135c/clarity-summary-live-recheck.json`.

## E. Privacy- en datavalidatie

**Genormaliseerde live paden**

De live `top_paths` bevatten uitsluitend veilige routenamen:

- `/de/kettingzagen/:model/` — 15 sessies
- `/de/modelle/` — 9 sessies
- `/` — 7 sessies
- `/de/kettingzagen/:model/ersatzteile/` — 5 sessies
- `/onderdelen/` — 4 sessies
- `/de/bladblazers/:model/` — 3 sessies
- `/onderdeelnummer/` — 3 sessies

Geen ruwe serienummers, paspoorttokens, model slugs, queryparameters of externe URL's in de live output.

**Geautomatiseerde privacycontroles**

- Live JSON-scan: geen `?` (query), geen ruwe serienummer- of paspoortpaden, geen `http://`/`https://`-links, geen `bearer`, geen JWT-achtige token en geen `CLARITY_API_TOKEN`-vermelding.
- Geen Clarity-gebruikers-ID's, opnamelinks, formulierinvoer, ruwe sessies of persoonlijke gegevens opgeslagen of gepubliceerd.
- URL-normalisatie is fail-closed: alleen bekende STIHLDecoder-routes; query en fragment altijd verwijderd; serienummerpaden → `/serienummer/` of `/de/serienummer/`; paspoorttoken → `/paspoort/`; redactionele slugs → vaste route; modelpaden → `/:category/:model/` met alleen gepubliceerde categorie; alleen canonieke 11-cijferige onderdeelnummers blijven exact; onbekende/externe/API-paden en traversal/controltekens worden gedropt.
- Regressietests in `tests/clarity_data_export.test.js` dekken gevoelige gegevens in zowel pad als queryparameters, plus serienummer-, paspoorttoken-, dubbele-run-, retentie-, fout- en lege-window-scenario's.
- Overlappende 72-uursvensters worden nooit opgeteld; `overlapping_windows: true` en de notitie in de output maken dit expliciet.
- `top_paths` hanteert een minimum van 3 sessies per afgebeeld pad.

## F. Eerste werkelijk opgehaalde statistieken

Meetvenster: rolling 72 uur UTC, vastgelegd `2026-12-22T22:36:35.852Z` (echte API-data).

### Overzicht (site-level)

| Metriek | Door API geleverde waarde |
|---|---|
| Traffic — `totalSessionCount` | 48 |
| Traffic — `totalBotSessionCount` | 28 |
| Traffic — `distinctUserCount` | 43 |
| Traffic — `pagesPerSessionPercentage` | 2,1458 |
| DeadClickCount | 48 sessies; 14,58% met metriek; 85,42% zonder; 11 page views; subTotal 63 |
| RageClickCount | 48 sessies; 0% met metriek; 0 page views; subTotal 0 |
| QuickbackClick | 48 sessies; 16,67% met metriek; 83,33% zonder; 9 page views; subTotal 9 |
| ExcessiveScroll | 48 sessies; 0% met metriek; 0 page views; subTotal 0 |
| ScriptErrorCount | 48 sessies; 0% met metriek; 0 page views; subTotal 0 |
| ErrorClickCount | 48 sessies; 0% met metriek; 0 page views; subTotal 0 |
| ScrollDepth — `averageScrollDepth` | 49,38 |
| EngagementTime — `totalTime` / `activeTime` | 66 / 48 (API-waarden) |

### Taal- en marktsamenvatting

- Clarity-paginasessies per genormaliseerde route: NL 3 paden / 14 pagina-sessies; DE 4 paden / 32 pagina-sessies. Dit is een som van pagina-sessies, geen unieke bezoekers; overlappende vensters worden niet opgeteld.
- First-party affiliateklikken (bestaande SQLite-telemetrie): 2.897 totaal (101 directe productklikken, 2.796 zoekfallbackklikken). Naar site-taal: NL 2.882 klikken, DE 15 klikken. Naar marktclassificatie: NL 2.867 (72 direct / 2.795 zoekfallback), DE 30 (29 direct / 1 zoekfallback).
- GSC-samenvatting (bestaande export, 2–29 november 2026): 4.002 impressies, 143 klikken, CTR 3,57%, gemiddelde positie 7,82; 500 geprioriteerde query's. Live GSC-API is niet beschikbaar in productie en de export bevat alleen query-dimensie, geen landingspagina-sessies.

### Veilige geaggregeerde vergelijking (`site_comparison`)

- 15 vergelijkingsrijen op genormaliseerde route, zonder individuele koppeling tussen Clarity-bezoekers en affiliateklikken of personen.
- Voorbeelden: `/de/kettingzagen/:model/` 15 Clarity-sessies vs. 6 first-party affiliateklikken; `/` 7 sessies vs. 2.787 klikken (grotendeels zoekfallback vanaf de homepage); `/onderdelen/` 4 sessies vs. 5 klikken; `/kettingzagen/:model/onderdelen/` geen Clarity-rij (onder de drempel van 3 sessies) vs. 35 klikken.
- Clarity levert alleen genormaliseerde route-sessies; first-party affiliateklikken zijn een uitgaande klik, geen verkoop of conversie.
- Niet automatisch gecombineerd (expliciet in `not_combined`): individuele bezoekerskoppeling, optelling van overlappende 72-uursvensters, GSC per landingspagina (niet gemeten in de export) en conversie/toerekening van klikken aan verkopen.

## G. Werking van de dagelijkse automatische synchronisatie

- De bestaande Render-webservice en bestaande persistente opslag worden gebruikt; geen tweede server of analytics-engine.
- Scheduler draait in-process na startup en voert maximaal één geslaagde import per UTC-dag uit.
- Maximaal 2 API-aanvragen per geslaagde import (site-totalen en URL-dimensie), binnen de officiële limiet van 10 aanvragen/dag en venster van maximaal 3 dagen.
- Beveiligingen: in-process lock tegen dubbele runs, fail-closed dagquota, veilige retry bij tijdelijke fouten (HTTP 429/5xx), alleen veilige foutcodes bij 401/403/429/5xx, geen token of ruwe response in logs, begrensde opslag met 14 rolling snapshots, en faal-dichte state-writes (`STATE_WRITE_FAILED` zonder API-calls).
- Historische snapshots blijven behouden; nieuwe snapshots worden nooit bij elkaar opgeteld vanwege overlappende tijdvensters.
- Live bewijs eerste run: snapshot vastgelegd `2026-12-22T22:36:35.852Z`; `history` heeft lengte 1. Een tweede endpoint-aanroep op 22:37Z gaf dezelfde `last_success_at` en `captured_at` en nog steeds `history`-lengte 1; de read-only monitorroute start dus geen nieuwe import en dezelfde dag wordt niet opnieuw geëxporteerd.
- De volgende automatische run volgt op de volgende UTC-dag; meerdaagse retentie is in dit releasevenster niet live af te wachten, maar is met de gerichte tests (dubbele runs, retries, quota, 401/403/429/5xx, ongeldige JSON/shape, state-write-fout, retentie 14, lege window) afgedekt.
- De bestaande statussen zijn geïmplementeerd en getest: `READY`, `WAITING_FOR_FIRST_SYNC`, `UNCONFIGURED`, `LAST_SYNC_FAILED`, `STALE_LAST_SYNC_FAILED`; live staat de route op `READY`.

## H. Behoud van alle bestaande commerciële gegevens

Read-only `coverage.json` vóór deploy (`bb0bc23a`, 22:34Z) en na deploy (`cfb18e41`, 22:37:57Z) zijn identiek op alle commerciële totalen (delta 0):

| KPI | Vóór deploy | Na deploy | Delta |
|---|---:|---:|---:|
| ACTIVE totaal | 18.409 | 18.409 | 0 |
| eBay ACTIVE | 14.809 | 14.809 | 0 |
| Amazon ACTIVE | 3.600 | 3.600 | 0 |
| Unieke koopbare onderdelen | 8.227 | 8.227 | 0 |
| NL-koopbare onderdelen | 7.691 | 7.691 | 0 |
| DE-koopbare onderdelen | 4.318 | 4.318 | 0 |
| Beide landen | 3.782 | 3.782 | 0 |
| Alleen NL | 3.909 | 3.909 | 0 |
| Alleen DE | 536 | 536 | 0 |
| Catalogusonderdelen | 18.480 | 18.480 | 0 |
| Model-fitments | 181.394 | 181.394 | 0 |
| Indexeerbare SEO-onderdelen | 3.843 | 3.843 | 0 |

- Amazon-overlay en eBay-aanbiedingen zijn niet aangepast; geen Amazon- of eBay-workflowwijziging in deze release.
- De bestaande website en database blijven werken: database connected/persistent, schema 4, `analytics_schema_ready: true`.
- Bewijs: `output/phase135c/coverage-before.json`, `output/phase135c/coverage-after.json`.

---

## Eindconclusie

PR #475 is afgerond en veilig gemerged als `cfb18e418b0cccad92997bf3386f056ec863418e`. Render draait deze commit. De officiële Microsoft Clarity API is succesvol benaderd zonder tokenlek, de live monitorroute geeft HTTP 200 / `READY` met echte geaggregeerde Clarity-data en privacyveilige genormaliseerde paden, de dagelijkse synchronisatie is begrensd en beveiligd ingericht, en de productiebaseline van 18.409 ACTIVE-aanbiedingen en 8.227 unieke koopbare onderdelen is volledig behouden.
