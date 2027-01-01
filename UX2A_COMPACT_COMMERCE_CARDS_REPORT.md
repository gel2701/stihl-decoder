# UX-2A — Compacte commercekaarten (P0 koopknoppen)

**Datum:** 2027-01-01
**PR:** #614 — `feat(ux2a): compact commerce cards met centrale koopcomponent`
**Branch:** `freebuff/ux2a-compact-commerce-cards`
**Head vóór merge:** `dc5dfef691123c12a58d9df185b6cfebb8119564`
**CI:** run `53213303662` — 10/10 groen (`quality-gate`, 6× `node-contract-shard`, `node-contract-tests`, `browser-e2e`, `trust-audit`)
**Squash op `main`:** `fa379f0c656f6620fb8b0fa5200482014b2c5226`
**Productie:** live waargenomen `2027-01-01T23:10:49Z`; `/api/version` commit `fa379f0c`, environment `production`, database connected/persistent, schema 4 (`deployed_at` hercontrole `2027-01-01T23:22:18Z`).
**Geen Codex Review.**

## Wat is gebouwd

Eén herbruikbare compacte koopcomponent in `src/components/MarketplaceButtons.js` (`renderCompactBuyOptionsHtml`), gebruikt via `renderMultiMarketplaceButtonsHtml` door alle bestaande server- en client-sites.

- **Eén geschikte directe aanbieding:** directe partnerknop `Koop bij Amazon`, `Koop bij eBay` of `Koop bij Bol` (DE: `Kaufen bei ...`), oranje alleen als primaire actie. Op mobiel volbreed (44px touchtarget).
- **Meerdere aanbiedingen:** één standaard zichtbare samenvatting `Bekijk koopopties (N)` (DE: `Kaufoptionen ansehen (N)`), compacte providerchips, aanbiedingen gegroepeerd per affiliatepartner, per partner maximaal één primaire oranje aanbieding en een ingeklapte `Meer aanbiedingen (N)`-optie. De panelen openen op verzoek via native `<details>/<summary>`.
- **Zoek-only fallbacks:** zichtbaar, grijs en als zoekopdracht gelabeld; bij directe aanbiedingen ingeklapt onder `Meer zoekopties`.
- **Presentatieranking en -dedupe:** alleen in de presentatielaag op bewezen compatibiliteit, relevantie, beschikbaarheid, levering naar de betreffende markt en betrouwbare prijs als tiebreaker. Identieke aanbiedingen worden in de presentatie ontdubbeld; alle distinct ACTIVE-aanbiedingen blijven in de DOM met originele affiliate-URL, tracking-ID's, `data-*`-attributen en `handleAffiliateClick`-payload.
- **Pagina-dedupe:** één koopcomponent per onderdeel per pagina; latere vermeldingen tonen een neutrale spronglink `Koopopties (N) →` / `Kaufoptionen (N) →` naar het eerste component.
- **Sitebrede toepassing:** homepage/direct-parts kaarten (`index.html`, `DirectPartsEngine`), serienummerresultaten, machinepagina's, onderdelenkaarten, interactieve diagramviewer/onderdeelrijen, onderdeeldetailpagina's (compacte quick-buy + neutrale volledige kaart-CTA), onderhouds- en servicekits, paspoort/Machinegarage, NL en DE. Geen dubbele weergave van dezelfde koopcomponent.
- **Ongewijzigd:** affiliate-engine, matchingregels, Two-Gate, ACTIVE-aanbiedingen, tags (`srihldecoder2-21`, `srihldecode00-21`, Bol `s=1573864`/`f=TXL`), telemetrie, indexatie/sitemap en SEO. Geen eBay API.

## Validatie lokaal en CI

- Nieuwe suite `tests/ux2a_compact_commerce.test.js` (6 tests): single direct CTA NL/DE, multi summary/partnergroepen/meer-aanbiedingen, zoek-only fallbacks, pagina-dedupe, `DirectPartsEngine`, MS 260-modelpagina zonder dubbele componenten en met resolveerbare dedupe-links.
- Bestaande presentatie-, label-, tracking-, affiliate- en DE/SEO-suites bijgewerkt voor de nieuwe labels en compacte hiërarchie; `npm run test:gate` 7/7 groen.
- Playwright-fixes voor de nieuwe UI-hiërarchie: compacte panelen openen in de koopknop-checks, `offer_position` uit het geklikte element, tweede trackingklik op een andere onderdeelrij, Bol-host in de CTA-check, hoofdletterongevoelige onderhoudsheading en 44px-mobielbreedte.
- Eerste trust-audit-run faalde op tijdelijke socketfouten op bestaande SR 420/440-routes; lokaal gaven dezelfde routes 200 en de hercontrole op `dc5dfef6` was 10/10 groen. Geen kwaliteitscontrole versoepeld.
- Afstemming met de commerciële acquisitieagent via `docs/AGENT_COORDINATION.md`; geen overlap met bestanden van Bol-acquisitie (#610/#616).

## Voor- en nameting productie (MS 260)

Methode: cloudbrowser Playwright, `getBoundingClientRect` + `checkVisibility`; analytics/telemetry/affiliate-click-routes geblokkeerd met 204; geen affiliatelinks aangeklikt. `defaultVisibleBuyControls` = zichtbare directe partnerankers + zichtbare compacte samenvattingen. Volledige data: `output/ux2a/before/metrics.json` en `output/ux2a/after/metrics.json`.

| Pagina / viewport | Meting | Voor | Na | Verschil |
| --- | --- | ---: | ---: | ---: |
| MS 260 model, desktop 1366×900 | Paginahoogte | 17.143 px (19,05 schermen) | 17.377 px (19,31 schermen) | +234 px (+1,4%)* |
| | Standaard zichtbare koopknoppen | 65 | 30 (18 direct + 12 samenvattingen) | −35 (−53,8%) |
| | Zichtbare oranje affiliatelinks | 35 | 18 | −17 (−48,6%) |
| | Median hoogte koopcomponent | 66 px | 64 px | −3,0% |
| MS 260 model, mobiel 390×844 | Paginahoogte | 29.664 px (35,15 schermen) | 29.310 px (34,73 schermen) | −354 px (−1,2%) |
| | Standaard zichtbare koopknoppen | 65 | 30 (18 direct + 12 samenvattingen) | −35 (−53,8%) |
| | Zichtbare oranje affiliatelinks | 35 | 18 | −17 (−48,6%) |
| | Median hoogte koopcomponent | 133 px | 64 px | −51,9% |
| MS 260 onderdelen, desktop 1366×900 | Paginahoogte | 8.408 px (9,34 schermen) | 6.954 px (7,73 schermen) | −1.454 px (−17,3%) |
| | Standaard zichtbare koopknoppen | 43 | 8 (3 direct + 5 samenvattingen) | −35 (−81,4%) |
| | Zichtbare oranje affiliatelinks | 23 | 3 | −20 (−87,0%) |
| | Median hoogte koopcomponent | 273 px | 68 px | −75,1% |

\* De desktop-paginahoogte van de MS 260 steeg licht doordat tussen de nulmeting (21:46Z) en de release andere commerciële releases extra aanbiedingen en modelsecties toevoegden (#605/#616). Op mobiel en op de onderdelenpagina daalde de paginalengte wel; het aantal standaard zichtbare koopknoppen en oranje affiliatelinks daalde op alle drie de metingen. Op de MS 260-modelpagina blijven daarnaast 12 neutrale dedupe-spronglinks zichtbaar (niet als koopknop geteld); de DOM behoudt alle aanbiedingen.

## Productiecontrole (na deploy)

Cloudbrowser op `https://www.stihldecoder.nl`, analytics/telemetry 204, geen affiliatelinks geopend:

- **NL MS 260 model** desktop 1366 en mobiel 390: 30 compacte componenten (18 single, 12 multi), 30 standaard zichtbare koopknoppen, 18 zichtbare oranje affiliatelinks, 12 zichtbare neutrale dedupe-links, 0 horizontale overflow, 0 page errors, 0 touchtargets onder 44px. Enkelvoudige directe CTA's (`Koop bij Amazon/eBay/Bol`) en multi-samenvattingen (`Bekijk koopopties (N)`) met providerchips.
- **NL MS 260 onderdelen** desktop 1366: 292 compacte componenten (33 single, 218 multi, 41 search), 8 standaard zichtbare koopknoppen (3 direct + 5 samenvattingen), 3 oranje affiliatelinks, median 68px, 0 overflow, 0 errors. Onderdeelkaarten tonen één compacte koopregel per kaart; onderhouds-highlight verwijst met neutrale spronglink naar de bestaande component.
- **DE MS 260 model** desktop en mobiel: 24 compacte componenten (11 single, 13 multi), 28 zichtbare koop-/zoekcontrols (11 directe partnerknoppen, 13 `Kaufoptionen ansehen`-samenvattingen, 4 zoekfallback-toggles), 11 zichtbare oranje affiliatelinks, 17 zichtbare neutrale dedupe-links, 0 overflow, 0 errors, 0 touchtargets onder 44px.
- **DE MS 260 onderdelen** (`/de/kettingzagen/ms-260/ersatzteile/`) desktop en mobiel: HTTP 200, 292 compacte componenten (97 single, 121 multi, 74 search), 9 zichtbare koop-/zoekcontrols, 4 oranje affiliatelinks, 0 overflow, 0 errors.
- **Onderdeeldetail `1123 120 1612`** desktop en mobiel: HTTP 200, één compacte quick-buy component (`Bekijk koopopties (3)` met Bol- en Amazon-chip), 0 overflow, 0 errors, 0 touchtargets onder 44px; de lagere volledige aanbiedingskaarten hebben neutrale CTA's. Interactietest mobiel: samenvatting opent; partner Bol toont één primaire oranje `Koop bij Bol` en `Meer aanbiedingen (1)`; na openen verschijnt de tweede Bol-aanbieding neutraal; partner Amazon toont één primaire oranje `Koop bij Amazon`; Bol-tracking `s=1573864&f=TXL` en Amazon-tag `srihldecode00-21` blijven behouden; 0 overflow.
- **NL homepage** desktop/mobiel en **passports** `/stihl-paspoort/` en `/de/maschinenpass/` mobiel: HTTP 200, 0 overflow, 0 page errors.
- **NL onderdelenzoeker** `?q=MS 260` desktop/mobiel: HTTP 200, 60 compacte componenten (48 multi, 8 search, 4 single), 36 zichtbare koop-/zoekcontrols, 2 oranje affiliatelinks, geen dubbele DOM-id's, 0 overflow, 0 errors.
- **Bestaande productiecontroles:** `de4_production_verification.mjs` 62/62 geslaagd (exit 0); `de3_launch_readiness.mjs` met `DE_INDEX_APPROVED=true` exit 2 met alleen de bestaande waarschuwing `evidence.de_refresh_runway` (eerste bewijs verloopt 2027-01-04), geen UX-2A-regressie.
- **Behoud:** 18.480 canonieke onderdelen en 181.394 model-onderdeelfitments; baseline-indexatie 843 indexeerbare onderdelen / minimaal 1.024 sitemap-URL's groen in de contracts; productie sitemaps NL 4.952 locs (3.911 onderdeeldetail) en DE 3.812 locs (2.791 onderdeeldetail); buyable productie 9.177 unieke koopbare onderdelen (NL 7.804, DE 6.176, beide 4.803), 25.247 ACTIVE-aanbiedingen (Amazon 8.380, eBay 16.738, Bol 129). Affiliate-engine en matchingregels ongewijzigd; 0 affiliatelinks geopend.

## Bewijs

- `output/ux2a/before/` — `metrics.json`, `ms-260-desktop.png`, `ms-260-mobile.png`, `ms-260-parts-desktop.png`.
- `output/ux2a/after/` — `metrics.json`, `production_validation.json`, `api_version.json`, `de4_production_verification.json`, `de3_launch_readiness.json` en screenshots:
  - `ms-260-desktop.png`, `ms-260-mobile.png`, `ms-260-parts-desktop.png` (volledige voor/na-vergelijking),
  - `ms-260-desktop-buy-section.png`, `ms-260-de-desktop-buy-section.png`, `ms-260-de-mobile-buy-section.png`, `ms-260-parts-cards-desktop.png`, `ms-260-mobile-maintenance.png`,
  - `onderdeel-11231201612-desktop.png`, `onderdeel-11231201612-mobile.png`, `onderdeel-11231201612-mobile-open.png`, `onderdeel-11231201612-mobile-open-all.png`.
- `tests/ux2a_compact_commerce.test.js`; documentatie/afstemming in `docs/AGENT_COORDINATION.md` en release-log in `docs/RELEASE_MERGE_PROTOCOL.md`.
