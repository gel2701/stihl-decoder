# Clarity Data Export — productie-integratie

## Status en werking
- Clarity website-tracking bestaat al en is uitsluitend actief na bestaande bezoekerstoestemming.
- De officiële Microsoft Clarity Data Export API wordt door dezelfde Render-webservice bevraagd.
- Render-omgeving: voeg beveiligd CLARITY_API_TOKEN toe. Leg de tokenwaarde **nooit** vast in code, logs, PR's of openbare rapporten.
- De scheduler begint kort na processtart en controleert vervolgens elke 30 minuten of de huidige UTC-dag al een successtatus heeft. Er vindt maximaal één succesvolle export per UTC-dag plaats.
- Maximaal 2 pogingen per UTC-dag; iedere poging gebruikt maximaal 2 API-aanvragen (projectlimiet: 10/dag). HTTP 401/403/429 blokkeert resterende pogingen die dag.
- API: GET https://www.clarity.ms/export-data/api/v1/project-live-insights, numOfDays=3, één aanvraag zonder dimensie en één met dimension1=URL.
- De API meldt een bewegend 72-uursvenster, geen exacte kalenderdagen. Dagelijkse snapshots overlappen; **nooit optellen** voor totaalsessies over langere periodes.

## Dataretentie, privacy en toegang
- De server bewaart alleen geaggregeerde, allowlisted numerieke Clarity-velden en maximaal 30 genormaliseerde STIHLDecoder-paden met minimaal drie sessies. Geen ruwe URL-queries, API-token, Clarity-ID's, opnamebeelden of formulierinhoud.
- Snapshotlocatie op bestaande persistente Render-schijf: naast DATABASE_PATH in analytics/clarity-export-v1.json.
- Bewaar maximaal 14 snapshots. Geen additionele betaalde worker/cron en geen nieuwe eBay- of Amazon-activatie.
- Openbare **geaggregeerde, alleen-lezen** rapportage: GET /api/database-monitor/clarity-summary.json. Deze retourneert status READY, WAITING_FOR_FIRST_SYNC, UNCONFIGURED, LAST_SYNC_FAILED of STALE_LAST_SYNC_FAILED; nooit ruwe API-data.
- Gebruikerssessies kunnen niet aan specifieke affiliateklikken of personen gekoppeld worden; vergelijk alleen geaggregeerde tijdvakken.
- De Clarity API levert **geen sessievideo's of volledige klik-eventtijdlijnen** via deze Data Export-verbinding. Gebruik hiervoor het bestaande Clarity-dashboard onder geldende toegang/consent.

## Validatie
- node --check src/analytics/ClarityExportClient.js
- node --check server.js
- node tests/clarity_data_export.test.js
- npm run test:gate
- GitHub CI volgens docs/RELEASE_MERGE_PROTOCOL.md
- Na deploy controleren: /api/database-monitor/clarity-summary.json en Render-logregel [clarity-export]. Status READY vereist een succesvol API-resultaat; aanwezige variabelenaam alleen bewijst geen geldige token.
- Zonder live API-antwoord geen succesclaim en geen verzonnen cijfers.

## Referentie
https://learn.microsoft.com/en-us/clarity/setup-and-installation/clarity-data-export-api
