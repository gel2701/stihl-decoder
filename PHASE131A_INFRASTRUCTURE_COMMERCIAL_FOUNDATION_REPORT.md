# Phase 131A — Infrastructure Optimization & Commercial Expansion Foundation

Datum: 2026-12-20 (UTC)
Branch: `freebuff/phase131a-infra-commercial`
Basis: `fb0afea3868aaad2581beac6ecd41d82f9347ae4` (`main`, PR #464)
Status: **afgerond en gemerged; productie gevalideerd** — PR #466, head `db45d2df3b85578091f2df2d172a05ace7d7a7da`, squash `df66c39abcc64bdb9874734738eb50731b6615c7`, CI 10/10 groen (run `50693300819`), gemerged 2026-12-20 23:18:37Z, Render-deploy waargenomen 23:20:20Z.

## 1. Samenvatting

Phase 131A verlaagt de repository- en geheugendruk, versnelt de canonieke SQLite-seed en maakt grote eBay-datasets lazy/streaming zonder de bestaande affiliate-engine, Two-Gate, bewijsregels, marktisolatie of SEO-gates te wijzigen. Daarnaast is een herbruikbare leveranciersadapter gebouwd, is Simon Profi-Technik via ADCELL 12457 onderzocht (programma beëindigd op 2026-03-01) en is Mijn Machinegarage als pure aggregatormodule + ontwerp voorbereid. Er zijn geen nieuwe affiliatelinks, contracten, routes of mailings geactiveerd.

## 2. Repositoryomvang vóór/na

| Meting | Vóór | Na | Verschil |
| --- | ---: | ---: | ---: |
| Getrackte bestanden | 9.073 | 9.091 | +18 |
| Getrackte omvang | 994,96 MB | 816,77 MB | −178,19 MB (−17,9%) |
| `output/` (getrackt) | 548,28 MB / 6.511 bestanden | 395,94 MB / 6.518 bestanden | −152,34 MB (−27,8%) |
| Release `main` inclusief gelijktijdige Phase 132 (`df66c39a`) | 9.073 bestanden / 994,96 MB | 10.128 bestanden / 823,96 MB | −171,00 MB (−17,2%) |

De eerste na-kolom is de geïsoleerde Phase 131A-delta bovenop `fb0afea3` (`repository_inventory.json`). Tijdens de release is `main` bijgewerkt met Phase 132 (PR #465, 1.037 extra bestanden / 7,07 MB); de definitieve release-inventaris staat in `output/phase131a/repository_inventory_release.json` (10.128 bestanden / 823,96 MB; output 403,01 MB). Ook na die samenvoeging blijft de repository 171,00 MB kleiner dan de nulmeting.

- Volledige inventaris en classificatie: `output/phase131a/repository_inventory.json` (productie-kritisch 811 bestanden / 115,43 MB; bewijsregistratie 1.355 / 284,14 MB; testfixture 382 / 4,56 MB; historisch archief 142 / 27,23 MB; reproduceerbare onderzoeksoutput 6.401 / 385,41 MB).
- 117 onderzoeksbestanden (190,55 MB) zijn gearchiveerd als gzip (12,07 MB; −178,47 MB, 93,7% kleiner). Elke entry heeft SHA-256, oorspronkelijke en gearchiveerde grootte; originelen zijn verwijderd en reproduceerbaar te herstellen met `node scripts/phase131a_research_archive.mjs --restore --file=<pad>`.
- Dynamische scanners/runtime-stores (52) en bestanden met een actieve verwijzing (57) zijn niet gearchiveerd; `output/phase131a/` is uitgesloten. Bewijsdata blijft inhoudelijk behouden.
- Ongebruikte Next.js/TSX-bestanden (`app/**`, `lib/database.ts`, `components/tools/GietklokHelper.tsx`) zijn via `git mv` naar `archive/legacy-nextjs/` verplaatst. De actieve `components/tools/GietklokHelper.js` en Tailwind-CSS zijn behouden; `package.json` bevat geen Next.js-afhankelijkheid.
- Alleen de aantoonbaar overbodige workflow `phase44c-r3-audit.yml` (1 run, oude SHAs) is naar `.github/workflows/archive/` verplaatst. De dagelijkse eBay-dispatch, dual-market-expansion, DE-evidence-refresh, kennisbank-, GSC- en CI-workflows blijven actief.
- Toekomstige archivering verloopt via `scripts/phase131a_research_archive.mjs` (`--plan`/`--apply`/`--restore`): alleen getrackte bestanden zonder actieve verwijzing, met vaste uitsluitingen voor dynamische paden en runtime-stores.

## 3. Backend: geheugen, lazy loading en SQLite

- `src/affiliate/EbayOfferJsonStream.js`: streaming JSON-slice scanner voor grote eBay-stores.
- `src/affiliate/EbayOfferStore.js`: `LazyEbayOfferMap` met byte-offsetindex; alleen opgevraagde onderdelen worden geparsed. Pariteitstest tegen de volledige store: 4.839 onderdelen / 12.031 aanbiedingen, 0 verschillen. Index ≈207 ms; eerste overlay-opvraging ≈492 ms.
- `src/affiliate/GermanRepositoryEvidence.js`: streaming repository-snapshot met `EBAY_DE`/`SHIPS_TO_DE_CONFIRMED`-prefilter en lazy overlay; bestaande Map-merge en marktisolatie blijven ongewijzigd.
- `src/databaseMonitor.js`: compacte runtime-rijen streamen (zware `product_evidence` wordt niet vastgehouden), buyable-snapshotcache met mtime/env-key en gedeelde mtime-/kill-switch-gevoelige cache voor de monitor- en buyable-endpoints.
- `data/seed.cjs`: veilige rebuild-PRAGMA's tijdens bulkinsert, indexen en `ANALYZE` na inserts, daarna WAL + checkpoint. Verified: `quick_check` ok, 507 modellen, 18.480 onderdelen, 181.394 fitments, 220.444 evidence-rijen, 15 indexen.
- Incrementele analytics-database is niet vervangen of gedupliceerd; de seed blijft een deterministische rebuild van de bestaande SQLite-architectuur. Een tweede affiliate-engine is niet gebouwd.

### Gemeten runtime (lokale productieachtige server, tijdelijke eBay-store)

Bron: `output/phase131a/runtime_baseline.json` (basis) en `output/phase131a/runtime_after.json` (laatste na-meting; de na-kolom hieronder noemt de mediaan van drie lokale na-metingen waar die afwijkt van het laatst opgeslagen bestand).

| Meting | Vóór | Na |
| --- | ---: | ---: |
| Seed/build (`data/seed.cjs`) | 7,578 s | 4,976 s (−34,3%) |
| Serverstart tot ready | 1.969 ms | 824 ms (mediaan 3 runs; bereik 622–2.138 ms) |
| RSS na ready | 596.352 kB | 172.496–180.096 kB (mediaan ≈172 MB; −71%) |
| VmHWM na passes | 1.463.652 kB | 1.038.636 kB (mediaan; −29%) |
| Koud `/api/database-monitor/coverage.json` | 1.211,2 ms | 2.288,2 ms (mediaan 3 runs; 1.318–2.311 ms) |
| Koud `/api/database-monitor/buyable-parts.json` | 1.262,5 ms | 1.943,6 ms (mediaan 3 runs; 932–2.107 ms) |
| Warm buyable | 1.589,5 ms | 13,0 ms (mediaan 3 runs; 11,5–29,6 ms) |
| Koud `/onderdeelnummer/` | 703,7 ms | 1.005,2 ms (mediaan 3 runs; 647–1.172 ms) |
| Warm `/onderdeelnummer/` | 71,0 ms | 42,9 ms (mediaan) |
| Koud `/de/` | 1.852,1 ms | 2.745,0 ms (mediaan 3 runs; 2.030–3.537 ms) |
| Warm `/de/` | 23,8 ms | 8,8 ms (mediaan) |

Toelichting: de koude eerste pass is in deze metingen niet sneller en de gedeelde runner vertoont veel variantie; de streaming parser kost ≈625 ms en de eerste monitor-call vult de gedeelde cache. De structurele winst zit in veel lager geheugengebruik (vooral na ready), duidelijk snellere warme monitor-/buyable-calls en een snellere seed. De volledige ruwe metingen staan in `output/phase131a/runtime_baseline.json` en `runtime_after.json`.

### Build en deploy

- `npm run build` is ongewijzigd opgebouwd uit `build:css` + `data/seed.cjs`; de seedtijd daalde van 7,578 s naar 4,976 s. CSS is niet functioneel gewijzigd.
- Render-deploytijd is niet direct meetbaar zonder Render-API-toegang; de waargenomen doorlooptijd na merge tot de productiecommit wordt na de release geregistreerd. De lokale opstart/seed-metingen hierboven zijn de reproduceerbare bouw/deploy-proxy's.

## 4. Frontend en workflows

- Alleen aantoonbaar ongebruikte Next.js/TSX-bestanden zijn gearchiveerd; alle actieve JavaScript-componenten, Tailwind-CSS en bestaande routes bleven staan.
- Workflowtriage: `phase44c-r3-audit.yml` gearchiveerd; `ebay-daily-dispatch.yml`, `dual-market-expansion.yml`, `de-evidence-refresh.yml`, `de-evidence-monitor.yml`, `gsc-weekly.yml`, kennisbankworkflows en `ci.yml` beschermd. `affiliate-growth-109g.yml` bleef actief (22 runs, laatste succes 2026-12-20).
- `phase46c_wave2_technical_evidence.test.js` blijft de officiële harvester-workflow controleren; niets versoepeld.

## 5. Leveranciersonderzoek Simon Profi-Technik (ADCELL 12457)

Vastgelegd in `output/phase131a/simon_profi_technik_adcell_12457_research.json`:

- **Toelating:** ADCELL-programma 12457 is beëindigd op **2026-03-01** (“Dieses Programm wurde am 01.03.2026 beendet.”). Aanmelding is niet mogelijk. Volgens publieke catalogus (Affilitizer) loopt het programma inmiddels via **AWIN** (merchantprofiel 113884); een nieuw contract vereist eigenaarstoestemming en accounttoegang.
- **Productfeed:** publiek adverteert het programma een CSV-feed van het assortiment; de generieke ADCELL-specificatie is gedocumenteerd (o.a. deeplink, titel, omschrijving, bruto prijs, valuta, minstens één van EAN/AAN/HAN, afbeelding, categorie, beschikbaarheid, levertijd). Een geautoriseerde Simon-feed-URL of export is niet beschikbaar; kolomnamen en actualiteit zijn niet geverifieerd.
- **STIHL OEM-/fabrikantnummers:** openbare productpagina's tonen 11-cijferige SKU's die overeenkomen met STIHL-bestelnummers (bijv. AutoCut 27-2 `40028202302`, Kombischlüssel `00008903400` met EAN `795711439088`). Of de feed dit als HAN of AAN levert, is onbewezen; de adapter accepteert alleen exact genormaliseerde 11-cijferige HAN/AAN en vereist daarna catalogus- en bewijscontrole.
- **Deeplinking:** ADCELL documenteert generieke deeplink-werbemittel; zonder actief programma en publisher-ID/template bestaat geen geldige tracking-URL. De adapter verzint nooit een link.
- **Levering NL/DE:** de merchant-verzendpagina bevestigt levering naar NL (GLS, tot 30 kg, € 7,90) en DE (GLS/Spedition; gratis vanaf € 49; Duitse eilanden uitgesloten); levertijd 2–8 werkdagen bij voorraad. Dit is merchant-informatie, geen affiliatie-toestemming en geen bewijs per aanbieding; bestaande per-markt verzend- en bewijscontroles blijven verplicht.
- **Commissie/rapportage:** openbare programmapagina noemde 3,85% verkoopcommissie, 30 dagen cookie, gemiddeld 67 (max. 140) dagen goedkeuring, gemiddeld mandje € 347,63; SEM niet toegestaan, PLA/cashback/coupon toegestaan, direct linking toegestaan. Officiële transactierapportage vereist een publisher-account en is niet ingezien; er zijn geen transacties of commissies geclaimd.

### Herbruikbare adapter

`src/affiliate/SupplierFeedAdapter.js`:

- Registry met `simon_profi_technik_adcell_12457` als `ENDED` (2026-03-01), `active: false`, `authorized: false`, geen feed-URL/template.
- CSV-parser (quoted fields, puntkomma/komma-detectie, embedded newlines), verplichte kolommen, strenge validatie van HTTPS-deeplink, EAN/GTIN, prijs, afbeelding, HAN/AAN en 11-cijferige onderdeelnormalisatie.
- Levert uitsluitend `SUPPLIER_FEED_CANDIDATE`-records met `activation_allowed: false`, `status: NEEDS_EVIDENCE`, `tracking_url: null`; `nl_delivery_proven` en `de_delivery_proven` blijven `false`.
- `selectPriorityPilotCandidates(records, priorityPartNumbers, { limit: 100 })`: harde cap van 100 exacte GSC-prioriteitsonderdelen, nooit activatie.
- Alleen voor een expliciet `ACTIVE_AUTHORIZED`-programma met eigenaarstoestemming én geconfigureerd deeplink-template kan een trackinglink worden gebouwd; standaard is de adapter uit en worden geen netwerkcalls gedaan.
- **Pilot niet uitgevoerd:** geblokkeerd door beëindigd programma, ontbrekende geautoriseerde feed en ontbrekende toestemming voor een nieuw contract. Geen fictieve links of nieuwe contracten.

## 6. Mijn Machinegarage

- `src/passport/MachineGarage.js`: pure `buildMachineGarage()` brengt bestaande MachineDossierManager-dossiers, herinneringen, open reparaties, onderhoudsintelligentie (`buildPersonalMaintenancePlan`) en agenda-export samen; NL/DE via dezelfde module met locale-specifieke teksten en gelijke samenvattingscijfers.
- `buildMachineGarageCalendarIcs()` hergebruikt de bestaande ICS-generator; agenda-export bevat geen serienummers.
- Lokale herinneringsvoorkeuren: standaard uit, expliciete consent-versie + tijdstip vereist, alleen e-mailadres/lead-dagen, geen serienummer/notities; `commercial_mail_enabled` kan niet op `true` en wordt afgewezen. `MACHINEGARAGE_EMAIL_DELIVERY_ENABLED` en `MACHINEGARAGE_COMMERCIAL_MAIL_ENABLED` staan hard op `false`; er is geen verzendfunctie, provider of serveropslag.
- Ontwerp en routebevindingen: `docs/MACHINEGARAGE_PHASE131A_DESIGN.md`. NL `/mijn-machines/` is lokaal 404; DE `/de/meine-maschinen/` en `/de/maschinenpass/` bestaan. Geen nieuwe route/redirect toegevoegd om dubbele SEO-pagina's of canonical-conflicten te voorkomen.

## 7. Affiliate- en SEO-pariteit

Productiebaseline vóór release (`output/phase131a/production_before.json`, 2026-12-20 22:56Z, commit `fb0afea3`):

- 507 modellen, 18.480 canonieke onderdelen, 181.394 fitments, 3.843 indexeerbare SEO-onderdelen.
- 18.142 ACTIVE-aanbiedingen (Amazon 3.600: NL 1.638 / DE 1.962; eBay 14.542 ACTIVE / 6.686 onderdelen).
- 8.022 unieke koopbare onderdelen (NL 7.670, DE 4.129; overlap 3.777; alleen NL 3.893; alleen DE 352).
- Overlay 154 aanbiedingen, 0 afgekeurd, 0 duplicaten; dispatcher blijft `DISABLED (DISPATCHER_DISABLED)`.

De wijzigingen zijn read-only op affiliate- en SEO-data; de nieuwe lazy/streaming-laag is met pariteitstests en bestaande dual-market/DE-tests gecontroleerd. De definitieve productiecontrole na deploy vergelijkt dezelfde tellers en wordt in de release-registratie vastgelegd.

## 8. Productieverificatie na release

- Productie `/api/version`: commit `df66c39abcc64bdb9874734738eb50731b6615c7`, environment `production`, database `connected: true`, `persistent: true`, `analytics_schema_ready: true`, schema 4.
- Catalogus/SEO-pariteit: 507 modellen, 18.480 onderdelen, 181.394 fitments en 3.843 indexeerbare SEO-onderdelen ongewijzigd.
- Aanbiedingen: 18.156 ACTIVE (Amazon 3.600: NL 1.638 / DE 1.962; eBay 14.556 ACTIVE / 6.686 onderdelen) en 8.022 unieke koopbare onderdelen (NL 7.670, DE 4.129; overlap 3.777; alleen NL 3.893; alleen DE 352). Ten opzichte van de 22:56-baseline is eBay +14 ACTIVE door de gelijktijdige Phase 132 op `main`; Phase 131A wijzigt geen affiliate- of SEO-data. Buyable, NL/DE, Amazon en indexeerbaarheid zijn exact gelijk.
- Routes: `/`, `/database-monitor/`, `/onderdeelnummer/`, `/onderdeelnummer/00006421239/`, `/de/`, `/de/ersatzteil/00006421239/`, `/stihl-paspoort/`, `/de/maschinenpass/` en `/de/meine-maschinen/` geven HTTP 200; CSP is afdwingend aanwezig en Report-Only ontbreekt. `/mijn-machines/` blijft HTTP 404 zoals vooraf vastgesteld (geen nieuwe route).
- Redirects: `http://www.stihldecoder.nl/` en `https://stihldecoder.nl/` gaan in 1 hop naar `https://www.stihldecoder.nl/`; `http://stihldecoder.nl/` blijft 2 hops (edge → https apex → www), bestaande eigenaar/edge-blokkade.
- `DE_INDEX_APPROVED=true node scripts/de4_production_verification.mjs`: **62/62 geslaagd**; `DE_INDEX_APPROVED=true node scripts/de3_launch_readiness.mjs`: **exit 0** met alle controles PASS. Bewijs: `output/phase131a/production_before.json` en `output/phase131a/production_after.json`.

## 9. Tests en validatie

- Nieuwe tests: `tests/phase131a_infrastructure_optimization.test.js` (4/4), `tests/phase131a_supplier_adapter.test.js` (6/6), `tests/phase131a_machinegarage.test.js` (2/2), toegevoegd aan `tests/run_current_production_tests.js`.
- `npm run test:gate` 7/7 groen; `git diff --check` en `node --check` op alle gewijzigde bestanden groen.
- Gericht groen: `de_international_parity`, `phase97_ebay_store_refresh`, `phase109a_memory_and_resilience` 5/5, `phase80_affiliate_activation` 12/12 (met `env -u EBAY_MARKETPLACE_ID`), `phase80_1_activation_pipeline` 8/8, `de4_german_production_launch`, `dual_market_expansion` 6/6, `phase104b_gsc_activation` en `phase109_ebay_expansion` 4/4, en de drie nieuwe Phase 131A-suites (12/12).
- GitHub Actions CI op de uiteindelijke head `db45d2df`: **10/10 groen** (quality-gate, browser-e2e, trust-audit, 6 contract-shards en node-contract-tests; run `50693300819`). De eerdere CI-run `50692690561` op `835c663e` was eveneens 10/10 groen.
- `phase80_affiliate_activation.test.js` faalt lokaal alleen door de sandbox-env `EBAY_MARKETPLACE_ID=EBAY_NL` (test verwacht default `EBAY_DE`); met `env -u EBAY_MARKETPLACE_ID` is deze 12/12 groen. Niet aan Phase 131A gerelateerd.

## 10. Resterende blokkades en eigenaarstoestemming

1. ADCELL 12457 is beëindigd; een nieuw contract via AWIN vereist eigenaarstoestemming en publisher-accounttoegang.
2. Geen geautoriseerde productfeed/export van Simon Profi-Technik; kolommapping HAN/AAN/EAN en actualiteit niet te verifiëren.
3. Geen publisher-ID/deeplink-template voor een actief contract; daarom geen pilot van max. 100 GSC-prioriteitonderdelen en geen officiële transactierapportage.
4. Machinegarage: UX-integratie en optionele NL-ingang `/mijn-machines/` wachten op eigenaar/SEO-besluit; e-mailherinneringen wachten op aparte privacy- en eigenaarstoestemming (geen commerciële mailing).
5. Bestaande blokkades blijven: geen Amazon Creators API-referenties, geen SiteStripe-batch, geen leveranciersfeed, geen Render-beheer/edge-toegang, Render-dispatcher uit (`EBAY_DAILY_DISPATCH_ENABLED`/token ontbreken), officiële Amazon/eBay/GSC-rapportagedata niet beschikbaar.
6. Koude eerste monitorcall en `/de/` zijn in de lokale nametingen niet sneller dan de basis; vervolgoptimalisatie van de streaming parser en route-cache verdient aandacht na productiemeting.
7. `http://stihldecoder.nl/` blijft een 2-hop-redirect; dit vereist een Render/Cloudflare-edge-regel en blijft de enige redirectblokkade.
