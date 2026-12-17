# Fase 124 — Live hervatting van 541 checkpoints na quotumreset

Datum: 2026-12-17 (UTC)
Productiecommit (functioneel): `f5b590dd2f779be8afd2b0f48e5a9467d6efead6` (PR #439, CI 10/10 groen)
Vorige productiecommit: `dd1147f64209127da9e6d83254a694a2f1bf5bc5`
Machineleesbare resultaten: `output/phase124/live_results.json`
Productiebewijs: `output/phase124/live/production_checks.json`, `coverage_after.json`, `buyable_after.json`, `version_after.json`

## Samenvatting

- Het live eBay Browse-quotum is na de reset opnieuw gemeten: **5.000 resterend** (limiet 5.000, gebruikt 0, reset `2026-12-18T08:00:00Z`, geen 429/block). Met de vaste veiligheidsreserve van 120 was het bruikbare budget 4.880 calls.
- Alle **541 bewaarde Phase 124-checkpoints** (441 P0, 100 P1) zijn hervat met de bestaande eBay-engine en de bestaande per-onderdeel/per-bestemming-ledgers. Geen nieuwe engine en geen nieuwe werkvoorraad.
- De run is uitgevoerd in **22 batches van maximaal 25 onderdelen** (eerst 2 onderdelen als testbatch, daarna 539 in de hoofdbatches). **0 fouten**, **0 onderdelen overgeslagen** en **0 resterende checkpoints**.
- **149 ACCEPT-aanbiedingen** (79 eBay.nl / 70 eBay.de) en 149 unieke onderdelen; 69 REVIEW, 193 REJECT, 130 NO_LISTING_FOUND.
- Add-only import: **118 ACTIVE-aanbiedingen toegevoegd** (73 nieuwe onderdelen + 45 extra zichtbare aanbiedingen; 48 eBay.nl / 70 eBay.de), **0 updates**, **0 conflicten**, **0 gate-afwijzingen**.
- Productie na Render-deploy `f5b590dd` (deployed `2026-12-17T09:19:39.589Z`): **118/118 nieuwe aanbiedingen PASS**, **39/39 retentie PASS**, NL 7.605 → **7.620**, DE 3.772 → **3.842**, gecombineerd 7.618 → **7.691**. Amazon ongewijzigd 3.600 ACTIVE / 2.180 onderdelen.

## Quotum en calls

| Meetpunt | Waarde |
|---|---:|
| Live quotum bij start (08:33:15Z) | 5.000 resterend (limiet 5.000, gebruikt 0) |
| Reset | 2026-12-18T08:00:00Z |
| Veiligheidsreserve | 120 |
| Bruikbaar budget | 4.880 |
| Testbatch (2 onderdelen) | 8 search-calls |
| Hoofdrun (539 onderdelen, 22 batches) | 1.956 search + 215 getItem = 2.171 calls |
| Totaal live calls alle 541 onderdelen | 2.179 |
| Live quotum na run (09:09:54Z) | 2.830 resterend (analytics count 2.170; lokaal 2.179 gemeten), geen 429/block |
| Reserve na run | ruim boven 120 (2.830 resterend) |

De 2 onderdelen uit de testbatch zijn als `CHECKPOINT_ALREADY_COMPLETE` overgeslagen in de hoofdbatch; hun 8 calls zijn apart geteld. De bewaarde invoercheckpoints in `output/phase124/checkpoints` zijn niet gewijzigd; de bijgewerkte live checkpoints staan in `output/phase124/live/checkpoints`.

## Hervatting en import

| Meetpunt | Voor | Na | Verschil |
|---|---:|---:|---:|
| Openstaande checkpoints | 541 | 0 | -541 |
| Verwerkte onderdelen | 0 | 541 | +541 |
| ACCEPT-aanbiedingen | 0 | 149 | +149 |
| REVIEW / REJECT / NO_LISTING_FOUND | 0 | 69 / 193 / 130 | — |
| Gemeten aanbiedingen | 0 | 149 | +149 |
| Al ACTIVE (zelfde listing) | — | 20 | — |
| Al koopbaar onderdeel | — | 56 (45 extra zichtbaar, 11 slot gevuld) | — |
| Klaar voor activatie | — | 73 | — |
| Add-only geïmporteerd | 0 | 118 (73 nieuw + 45 extra) | +118 |
| eBay.nl / eBay.de aanbiedingen | — | 48 / 70 | — |
| Levert naar NL / DE (geïmporteerd) | — | 57 / 70 | — |
| Updates / conflicten / gate-afwijzingen | — | 0 / 0 / 0 | — |
| Archief ACTIVE | 11.167 | 11.285 | +118 |
| Archief NL / DE | 7.117 / 4.050 | 7.165 / 4.120 | +48 / +70 |
| Archief actieve onderdelen | 4.131 | 4.243 | +112 |
| Eerste NL-koopmogelijkheid | 0 | 15 | +15 |
| Eerste DE-koopmogelijkheid | 0 | 70 | +70 |
| Eerste gecombineerde koopmogelijkheid | 0 | 73 | +73 |

De 73 nieuwe onderdelen bestaan uit 5 nieuwe NL-only onderdelen, 58 nieuwe DE-only onderdelen en 10 nieuwe onderdelen die beide landen dekken. Daarnaast kregen 2 bestaande NL-koopbare onderdelen (`00009302414`, `00009302543`) hun eerste DE-levering. Daardoor groeit DE met 70 koopbare onderdelen (68 nieuwe DE-onderdelen + 2 bestaande onderdelen) en gecombineerd met 73.

## Productiedekking

Gemeten via `/api/database-monitor/buyable-parts.json`; snapshot na deploy gegenereerd `2026-12-17T09:24:08.372Z` op commit `f5b590dd2f779be8afd2b0f48e5a9467d6efead6`.

| Meetpunt | Voor | Na | Verschil |
|---|---:|---:|---:|
| Unieke koopbare onderdelen NL | 7.605 | 7.620 | +15 |
| Unieke koopbare onderdelen DE | 3.772 | 3.842 | +70 |
| Unieke koopbare onderdelen gecombineerd | 7.618 | 7.691 | +73 |
| Beide landen | 3.759 | 3.771 | +12 |
| Alleen NL | 3.846 | 3.849 | +3 |
| Alleen DE | 13 | 71 | +58 |
| Geen van beide | 10.862 | 10.789 | -73 |
| eBay ACTIVE-aanbiedingen (productie) | 13.735 | 13.835 | +100 |
| eBay actieve onderdelen (productie) | 6.146 | 6.220 | +74 |
| Amazon ACTIVE-aanbiedingen / onderdelen | 3.600 / 2.180 | 3.600 / 2.180 | 0 / 0 |

## Productieverificatie

- **118/118** geïmporteerde aanbiedingen PASS: voor elke aanbieding zijn de NL-pagina en de DE-pagina opgevraagd (HTTP 200, onderdeelnummer aanwezig, campagne `5339245312` aanwezig).
- **Eerste kooplinks** (15 NL, 70 DE): het exacte geïmporteerde item staat als directe kooplink op de pagina van het bevestigde land, met campagne-ID. Op pagina's van een land zonder bewijs voor die aanbieding staat geen directe link naar dat item.
- **Extra aanbiedingen** (waaronder 17 extra NL-aanbiedingen op al koopbare onderdelen): de pagina houdt een geldige directe kooplink voor het bevestigde land; de extra aanbieding verdringt de bestaande primaire link niet en verschijnt niet als directe link in het andere land.
- **Bewijsbehoud in productie:** 2 DE-aanbiedingen (`00009302414`, `00009302543`) hadden in de productiebaseline al bevestigde NL-levering voor marktplaats `ebay.de`; de productiestore beschermt dat eerdere NL-bewijs. Het archiefrecord zelf bewijst alleen DE (`ships_to_nl=false`, `ships_to_de=true`); er is geen NL-bewijs verzonnen. De NL-pagina toont de bestaande NL-bevestiging en de DE-pagina toont de nieuwe DE-kooplink.
- **Retentie:** **39/39 PASS** (38 aanbiedingen uit Fase 123 + 1 aanbieding uit Fase 124 offline) blijven koopbaar voor hun bevestigde landen. Geen verlies van NL-, DE- of gecombineerde dekking.
- **Badges:** alleen zichtbaar bij bevestigd landbewijs; geen DE-badge zonder DE-bewijs en geen NL-badge zonder NL-bewijs. Amazon is ongewijzigd.

## Release en checks

- PR **#439** (head `428e8409dd05721f6b65655d2339256b79eb5b06`), CI-run `50017838020`: **10/10 checks groen** (6 contract-shards, node-contract-tests, trust-audit, browser-e2e, quality-gate).
- Squash-merge: **`f5b590dd2f779be8afd2b0f48e5a9467d6efead6`**. Render-deploy bevestigd via `/api/version` (`deployed_at` `2026-12-17T09:19:39.589Z`).
- Lokale checks: `npm run test:gate` 7/7, Phase 122 9/9, Phase 123 9/9, Phase 124 7/7, `node --check` en `git diff --check` groen. De gepinde archieftellingen in de Phase 122- en Phase 124-tests zijn bijgewerkt naar 11.285 ACTIVE / 4.243 actieve onderdelen.
- Nieuwe scripts: `scripts/phase124_resume_live.mjs`, `scripts/phase124_import_live.mjs`, `scripts/phase124_verify_live_production.mjs`, `scripts/phase124_build_live_results.mjs`.
