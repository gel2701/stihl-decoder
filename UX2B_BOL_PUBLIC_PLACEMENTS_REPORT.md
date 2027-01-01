# UX-2B — Publieke plaatsing van de Bol-handoff (#607)

**Datum:** 2027-01-01  
**Branch:** `freebuff/ux2-bol-placements` (head `32ea066d080018d4b11b2f91e1e0175b3d7a28a3`, na schone main-merge met PR #609)  
**PR:** #612 — squash `8c5d9998b9444d34902afe357de887e030f77f94`  
**CI:** run `53191523694` — 10/10 groen (`quality-gate`, 6× `node-contract-shard`, `node-contract-tests` inclusief `tests/ux2_bol_placements.test.js`, `trust-audit`, `browser-e2e`)  
**Productie:** live `2027-01-01T20:14:15Z`; hercontrole `20:16:18Z` op `/api/version`: commit `8c5d9998b9444d34902afe357de887e030f77f94`, `environment: production`, database connected/persistent, schema 4.

## Bron en opdracht

`output/bol/ux2_bol_handoff.json` uit Bol PR #607 (squash `35fa42ed`, 51 → 57 ACTIVE Bol-aanbiedingen). De handoff noemt drie open punten die samen vijf publieke plaatsingen opleveren:

- drie ACTIVE onderdeelaanbiedingen zonder zichtbare koopknop;
- twee modelaanbiedingen zonder OEM-onderdeelnummer die wachten op publieke plaatsing.

De Uniforme UX-2-CTA is `Bekijk op Bol.com`. De handoff spreekt over de actie "Koop bij Bol"; de zichtbare knoptekst blijft conform UX-2 `Bekijk op Bol.com` (bestaande tests verbieden de oude tekst `Koop bij Bol`).

## Doorgevoerde wijzigingen

| Onderdeel | Bestand | Resultaat |
|---|---|---|
| Niet-canonieke onderdeelpagina | `src/components/PartDetailPageTemplate.js` | Fallbackpagina haalt uitsluitend directe Bol-aanbiedingen (`market: 'NL'`) uit de bestaande centrale engine (`getPartAffiliateOffers`), toont titel/merk, productlabel en de uniforme CTA via `renderMultiMarketplaceButtonsHtml`, plus link naar de onderdelenzoeker. `noindex, follow` (meta én `X-Robots-Tag`) blijft behouden. |
| Onderdeelzoeker | `src/components/PartsDiscoveryPageTemplate.js` | Voor een niet-canoniek 11-cijferig onderdeelnummer met ACTIVE Bol-aanbieding verschijnt een kaart "Actieve aanbieding" met uniforme CTA, correcte productvermelding en interne link naar `/onderdeelnummer/<nummer>/`. |
| Modelpagina | `src/components/ModelPageTemplate.js` | NL-modelpagina's tonen een aparte sectie "Aanbieding voor STIHL <model>" met uitsluitend modelaanbiedingen zonder onderdeelnummer (`match_basis: EXPLICIT_MODEL_COMPATIBILITY`). Eerlijke tekst: gekoppeld aan model en producttype, geen bewezen STIHL-onderdeelnummer. Label `Aftermarket`, `data-model-offer-oem-linked="false"`, uniforme CTA met `modelContext`/`modelSlug` en bestaande tracking. Gekoppelde onderdeelaanbiedingen van hetzelfde model worden niet gedupliceerd. |
| Regressietest | `tests/ux2_bol_placements.test.js`, `tests/run_current_production_tests.js` | Nieuwe gerichte suite (4 tests) controleert alle drie onderdeelpagina's, zoekroutes, negen modelpagina's, MS 192-afwezigheid, `noindex`, CTA/href/tracking en provider-isolatie. |

## Vijf publieke plaatsingen

### Drie ACTIVE onderdeelaanbiedingen

| Onderdeelnummer | Bol-product-ID | Aanbieder / titel | Route(s) |
|---|---|---|---|
| `11271201610` | `9300000394737782` | PerfektGarten — luchtfilter voor kettingzaag Stihl MS 290/390 (Aftermarket) | `/onderdeelnummer/11271201610/` en `/onderdelen/?q=11271201610` |
| `42410074101` | `9300000447434588` | Stihl servicekit 37 voor BG 86 / SH 86 (Onderhoudsset) | `/onderdeelnummer/42410074101/` en `/onderdelen/?q=42410074101` |
| `42411404400` | `9300000250412784` | BPC Parts — luchtfilter passend op BG 56/66, SH 56/86 (Aftermarket) | `/onderdeelnummer/42411404400/` en `/onderdelen/?q=42411404400` |

### Twee modelaanbiedingen zonder OEM-nummer

| Bol-product-ID | Producttype / merk | Modelpagina's |
|---|---|---|
| `9300000132806446` | Luchtfilter — BoParts (Aftermarket) | `/bladblazers/br-500/`, `/bladblazers/br-550/`, `/bladblazers/br-600/` |
| `9300000250181394` | Zaagketting — Merkloos / Sans marque (Aftermarket) | `/kettingzagen/ms-210/`, `/kettingzagen/ms-211/`, `/kettingzagen/ms-230/`, `/kettingzagen/ms-231/`, `/kettingzagen/ms-250/`, `/kettingzagen/ms-251/` |

## Behoud van goedgekeurde regels

- Geen wijziging aan `data/affiliate/bol_offers.json`, ACTIVE-statussen, matchingregels, `Two-Gate`-regels, de centrale affiliate-engine of tracking (`s=1573864`, `f=TXL`).
- Geen nieuwe OEM-koppeling, pasvormclaim, prijs of voorraad verzonnen; modeltekst benoemt expliciet dat er geen bewezen STIHL-onderdeelnummer is gekoppeld.
- De drie onderdeelnummers zijn niet toegevoegd aan de indexeerbare set of sitemap; beide pagina's geven `noindex, follow` in meta en `X-Robots-Tag`.
- Bol blijft NL-only; geen eBay API-verbruik; geen Codex Review.

## Validatie

### Lokaal

- `node tests/ux2_bol_placements.test.js`: 4/4 groen.
- `tests/bol_affiliate_integration.test.js`: groen.
- `tests/ux2_conversion_catalog.test.js`: 9/9 groen.
- `tests/phase54a_h_amazon_link_integrity.test.js`: groen.
- `tests/phase104b_gsc_activation.test.js`: groen.
- `tests/de_international_parity.test.js`: 8/8 groen.
- `tests/phase135_clarity_ux.test.js`: groen.
- `npm run test:gate`: groen; `git diff --check`: schoon.
- Eerste `trust-audit`-run op `19b02e10` meldde 4 tijdelijke HTTP-clientfouten (door de audit als status 500 gerapporteerd) op bestaande routes die afzonderlijk 200 gaven en geen verband houden met deze wijzigingen; de herrun was groen. De finale CI-run `53191523694` op `32ea066d` is 10/10 groen.

### Productie (cloudbrowser)

Methode: productie `https://www.stihldecoder.nl`, NL desktop 1366×900 en mobiel 390×844, analytics/telemetry/Clarity/GA geblokkeerd met HTTP 204. **Geen affiliateklikken en geen testaankopen**; alleen de interne klikroute van zoeken naar de onderdeelpagina is doorlopen.

- **Onderdeelpagina's (3):** HTTP 200, `X-Robots-Tag: noindex, follow` en `<meta name="robots" content="noindex, follow">`, sitemap bevat geen van de vijf targets (0 treffers). Alle drie tonen de sectie `data-noncanonical-active-offers="true"` met `Bekijk op Bol.com` (160×44 px, desktop en mobiel), `href` naar `partner.bol.com/click/click` met `p=2&t=url&s=1573864&f=TXL`, juiste product-ID, `rel="sponsored nofollow noopener"` en `handleAffiliateClick`-tracking (`provider: bol`, `offer_id`, `page_type: part_detail`). Geen `Koop bij Bol`, geen `€`, geen `Op voorraad`, geen horizontale overflow, 0 page errors.
- **Zoekroutes (3):** `/onderdelen/?q=<nummer>` toont de kaart `data-search-noncanonical-offers="1"` met `Bekijk op Bol.com`, `s=1573864`/`f=TXL`, juiste product-ID en interne link naar `/onderdeelnummer/<nummer>/`. De volledige bezoekersroute `zoeken → interne link → onderdeelpagina` is voor `11271201610` doorlopen en kwam op de juiste pagina uit.
- **Modelpagina's (9):** alle negen tonen precies één modelsectie met uitsluitend de bedoelde modelaanbieding (`9300000132806446` of `9300000250181394`), `data-model-offer-oem-linked="false"`, label `Aftermarket`, producttype, eerlijke modeltekst, `Bekijk op Bol.com` (160×44 px; desktop alle negen, mobiel gecontroleerd op BR 500 en MS 210), `href` met `s=1573864`/`f=TXL` en juiste product-ID, `subid=sd_bl_nl_model_m…` en `handleAffiliateClick`. Geen `Koop bij Bol`, geen `€` of voorraadclaim in de modelsectie, geen horizontale overflow, 0 page errors. `/kettingzagen/ms-192/` toont geen model-Bol-sectie.
- **Overig:** `/api/version` bevestigt commit `8c5d9998b9444d34902afe357de887e030f77f94` in `production`, database connected/persistent.

### Bewijs

- Screenshots: `output/ux2/ux2b/` (3 onderdeelpagina's desktop, 3 mobiel, 1 doorklikroute, 1 zoekroute desktop, 4 modelscreenshots desktop/mobiel).
- Gestructureerde productie-evidence: `output/ux2/ux2b/production_validation.json`.

## Open punten

- Geen open blocker voor deze vijf plaatsingen. De echte conversie/commissieopbrengst van Bol is niet in deze validatie gemeten; er zijn geen affiliateklikken of testaankopen uitgevoerd.
