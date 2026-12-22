# Clarity Data Export — productie-integratie

## Status en werking
- Clarity website-tracking bestaat al en is uitsluitend actief na bestaande bezoekerstoestemming.
- De officiële Microsoft Clarity Data Export API (`https://www.clarity.ms/export-data/api/v1/project-live-insights`) wordt door dezelfde Render-webservice bevraagd met het bestaande beveiligde `CLARITY_API_TOKEN`. De tokenwaarde staat nooit in code, logs, snapshots, PR's of openbare rapporten.
- De scheduler start kort na processtart en controleert elke 30 minuten of de huidige UTC-dag al een geslaagde export heeft. Er vindt maximaal één geslaagde export per UTC-dag plaats; dubbele of gelijktijdige runs worden geblokkeerd.
- Maximaal 2 pogingen per UTC-dag; een geslaagde poging gebruikt precies 2 API-aanvragen (`numOfDays=3` zonder dimensie en met `dimension1=URL`), ruim onder Microsofts limiet van 10/dag. HTTP 400/401/403/429 stopt verdere pogingen die dag; 5xx en netwerkfouten blijven binnen de daglimiet van 2 pogingen.
- De API levert een bewegend venster van de laatste 72 uur (geen exacte kalenderdagen, geen datum per rij, geen historische backfill). Elke snapshot draagt `window: "rolling_previous_72_hours_utc"`, `window_hours: 72` en `overlapping_windows: true`; snapshots worden nooit bij elkaar opgeteld.
- De API gebruikt PascalCase-metrieknamen (`Traffic`, `EngagementTime`, `ScrollDepth`, `DeadClickCount`, `RageClickCount`, `QuickbackClick`, `ExcessiveScroll`, `ScriptErrorCount`, `ErrorClickCount`, eventueel `PopularPages`) en de bijbehorende velden (`totalSessionCount`, `totalBotSessionCount`, `distinctUserCount`, `totalTime`, `activeTime`, `averageScrollDepth`, `sessionsCount`, `sessionsWithMetricPercentage`, `sessionsWithoutMetricPercentage`, `pagesViews`, `subTotal`). Alleen werkelijk aanwezige, allowlisted numerieke velden worden opgeslagen; ontbrekende metrieken worden weggelaten en nooit als nul getoond. `totalBotSessionCount` is inbegrepen in `totalSessionCount`.

## Dataretentie, privacy en toegang
- De server bewaart alleen geaggregeerde, allowlisted numerieke Clarity-velden en maximaal 30 genormaliseerde STIHLDecoder-rout enamen met minimaal drie sessies. Snapshots bevatten geen ruwe URL-queries, Clarity-gebruikers-ID's, sessie-ID's, opnamebeelden, formulierinhoud of tokens.
- URL-normalisatie is fail-closed: alleen bekende STIHLDecoder-routes worden toegestaan. Queryparameters en fragmenten worden altijd verwijderd. Serienummerpaden (`/serienummer/...`, `/de/serienummer/...`) worden gereduceerd tot de routenaam; paspoorttokens tot `/paspoort/`; redactionele slugs tot `/gidsen/`, `/reparatie/`, `/de/reparatur/`, `/vergelijk/` of `/waarde/`; modelpaden tot `/:category/:model/` met alleen een gepubliceerde categorie. Alleen canonieke 11-cijferige onderdeelnummers blijven zichtbaar op onderdeelroutes. Onbekende paden, externe hosts, API-paden en besturings- of traversaltekens worden gedropt.
- Snapshotlocatie op de bestaande persistente Render-schijf: naast `DATABASE_PATH` in `analytics/clarity-export-v1.json`. Bewaar maximaal 14 snapshots; geen additionele betaalde worker/cron en geen nieuwe eBay- of Amazon-activatie.
- Openbare **geaggregeerde, alleen-lezen** rapportage: `GET /api/database-monitor/clarity-summary.json` (HTTP 200, `Cache-Control: public, max-age=300`, `X-Robots-Tag: noindex, nofollow`). Statussen: `READY`, `WAITING_FOR_FIRST_SYNC`, `UNCONFIGURED`, `LAST_SYNC_FAILED`, `STALE_LAST_SYNC_FAILED`. `READY` verschijnt pas na een geslaagde echte API-aanroep met gevalideerde JSON. Een ingestelde tokenvariabele alleen is geen bewijs van een werkende verbinding.
- `data_state` is `MEASURED` of `EMPTY_WINDOW`; `overview_metrics_not_returned` noemt expliciet welke metrieken Microsoft in het venster niet leverde.
- Foutcodes in state/logs zijn uitsluitend veilige codes als `API_HTTP_401`, `API_HTTP_429`, `API_HTTP_503`, `NETWORK_ERROR`, `INVALID_JSON_RESPONSE` en `INVALID_RESPONSE_SHAPE`; er worden nooit tokens, ruwe bodies of URL-query's gelogd.

## Gecombineerde sitevergelijking (zonder nieuwe analytics-engine)
- Hetzelfde endpoint voegt een `site_comparison`-blok toe met een veilige, geaggregeerde vergelijking:
  - Clarity: genormaliseerde populaire routes, sessies per route, frustratie- en engagementmetrieken en NL/DE-routesamenvatting;
  - bestaande eerste-partij `analytics_events` via `getOutboundTelemetrySummary()`: totalen echte affiliateklikken, directe productklikken, zoekfallbacks, NL/DE-taal- en marktverdeling en genormaliseerde `top_pages`;
  - bestaande GSC-prioriteitssamenvatting (`output/phase119/gsc_priority.json`) als aparte bron: alleen query-/aanvraagdemand, geen landingspagina-sessies.
- Clarity-bezoekers worden nooit aan individuele affiliateklikken, paspoorten of personen gekoppeld. De Clarity-vensters (72 uur) en first-party-totalen (eigen periode) verschillen; de vergelijking is geen conversie- of CTR-claim. GSC-landingspagina's worden niet automatisch per pagina gecombineerd zolang de bestaande export die niet bevat; dit staat expliciet in `not_combined`.

## Validatie
- `node --check src/analytics/ClarityExportClient.js`
- `node --check server.js`
- `node tests/clarity_data_export.test.js`
- `npm run test:gate`
- GitHub CI volgens `docs/RELEASE_MERGE_PROTOCOL.md`
- Na deploy controleren: `/api/version` en `/api/database-monitor/clarity-summary.json` (HTTP 200, geldige JSON, status `READY` en echte metrieken), plus Render-logregel `[clarity-export]`.
- Zonder live API-antwoord geen succesclaim en geen verzonnen cijfers.

## Referentie
https://learn.microsoft.com/en-us/clarity/setup-and-installation/clarity-data-export-api
