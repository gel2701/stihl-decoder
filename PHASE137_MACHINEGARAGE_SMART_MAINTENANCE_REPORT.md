# Fase 137 — Machinegarage Smart Maintenance & Parts Watch

**Status:** afgerond, gemerged (PR #483) en live in productie op `d7ac6bfeb9e0c26844b7e1ac2abd70fd2ac618d7`.
**Productie:** `https://www.stihldecoder.nl` — live sinds 2026-12-23T08:21:39Z; live verificatie 2026-12-23T08:22:52Z (18/18 controles geslaagd).
**Branch:** `freebuff/phase137-smart-maintenance` (basis `c423b61373f1a6dfb3a5230f72436ccf540843af`) → squash-merge `d7ac6bfeb9e0c26844b7e1ac2abd70fd2ac618d7`.
**CI:** run `51283893747` — 10/10 groen (`quality-gate`, 6× `node-contract-shard`, `node-contract-tests`, `trust-audit`, `browser-e2e`).
**Documentatie-PR:** deze rapport-/docs-registratie op `freebuff/phase137-docs`.

## 1. Samenvatting

Fase 137 voegt een persoonlijke, local-first onderdelenlijst en Parts Watch toe aan de bestaande Machinegarage, plus persoonlijke onderhoudstaken met `.ics`-export, een toestemmingsgestuurd User Demand-signaal als begrensde extra prioriteit in de bestaande affiliate-werkvoorraden, een Database Monitor-sectie en een uitbreidbare leveranciersadapter met een voorbereid Bol.com-account.

Er is geen tweede paspoort, geen tweede affiliate-engine, geen tweede dossieropslag en geen nieuwe productcatalogus gebouwd. De bestaande koopknopvolgorde, Two-Gate, ACTIVE-registers, SEO-canonicals en sitemaps zijn niet gewijzigd. Er is geen account, geen e-mailverzending, geen tracking zonder toestemming en geen nieuwe leverancier geactiveerd. Live affiliate-uitbreiding in deze fase bleef op **0 calls** omdat de resterende eBay Browse-quota (110) onder de bestaande veiligheidsreserve ligt.

## 2. Hergebruikte architectuur

| Bestaand onderdeel | Gebruik in Fase 137 |
| --- | --- |
| Machinepaspoorthub NL `/stihl-paspoort/` en DE `/de/meine-maschinen/` | Nieuwe sectie `#machinegarage-parts-watch` met gedeelde clientmodule; geen nieuwe route of account |
| Bestaande machinedossiers (V2, local-first) | Dossierlijst en modelnamen voor persoonlijke taken; geen extra opslag van dossiers |
| Bestaande `.ics`-export in `MachineGarage.js` / Machinegarage-hub | Bestaande export behouden; persoonlijke taken krijgen een eigen `buildPersonalTasksIcs` zonder serienummer, notitie of affiliatelink |
| Bestaande onderdeelpagina's en modelonderdelenpagina's (NL + DE) | Knoppen voor bewaren/volgen via één gedeelde serverhelper `PartsListButtons.js` en één clientmodule `PartsListPageControls.js` |
| Bestaande runtime ACTIVE-/buyable-sets en `needs_evidence_candidates.json` | Parts Watch-status en User Demand-koppelvlak; geen nieuwe voorraad- of prijsbron |
| Bestaande affiliate-prioriteit (`GrowthPriority.js`, `CommercialWorkqueueBuilder.js`) | Optionele, begrensde `userDemand`-score; geen nieuwe queue en geen nieuwe kandidaten |
| Bestaande analytics/consent/telemetry (`AnalyticsTracker.js`, `SiteAnalytics.js`, `server.js`) | Nieuwe eventtypes met bestaande consent-gate, botfilter, allowlist en `is_test`-scheiding |
| Bestaande Database Monitor (`databaseMonitor.js`) | Read-only `parts-watch.json` en nieuwe monitor-sectie; geen persoonsgegevens of testdata |
| Bestaande supplier-adapter (`SupplierFeedAdapter.js`) | Uitgebreid met capability-model en Bol.com-entry zonder credentials of activatie |

## 3. Persoonlijke onderdelenlijst

- **Bewaren** kan vanaf modelonderdelenpagina's, onderdeelnummerpagina's en de Machinegarage-hub (NL en DE). De knoppen staan na de bestaande directe koopknoppen, zodat de koopknop dicht bij de onderdeelkop blijft (bewezen met `tests/phase79b_amazon_buy_buttons.test.js`).
- **Velden:** origineel onderdeelnummer, naam, machine/model + uitvoering, compatibiliteitsstatus, aantal, lokale notitie, datum, koopmogelijkheid (bestaande status, zonder prijs-, voorraad- of leveringsclaim), en de statussen `SAVED` (bewaard), `PURCHASED` (aangeschaft), `RECEIVED` (ontvangen), `INSTALLED` (gemonteerd).
- **Dedupe:** sleutel `part_number|model_slug|variant`; dezelfde combinatie maakt nooit een tweede record. Een bewaard onderdeel zonder bewezen fitment wordt nooit automatisch compatibel: alleen `CONFIRMED_BY_FITMENT` bij bewezen fitment, anders `NOT_PROVEN_FOR_MODEL` of `NO_MACHINE_SELECTED`.
- **Local-first:** opslag in `localStorage` onder `stihl_machinegarage_parts_v1`; notities blijven lokaal en worden nooit naar de server gestuurd. Geen e-mailinvoer en geen registratie.
- **Back-up/import/verwijderen:** lokale JSON-back-up met formaat `stihldecoder-machinegarage-parts-backup`, add-only import met validatie en lokale verwijdering; gecontroleerd in contracttest en Playwright.
- **NL/DE-pariteit:** Nederlandse en Duitse labels, knoppen, statusmeldingen, taken en `.ics`-inhoud; Duits gebruikt `Teil merken`, `Gemerkt ✓`, `Gespeicherte Teile` en Duitse `PRODID`.

## 4. Parts Watch

- **Statussen:** `NO_VERIFIED_OFFER`, `NEEDS_EVIDENCE`, `AVAILABLE`, `NO_LONGER_AVAILABLE`. `NEEDS_EVIDENCE` wordt alleen afgeleid uit bestaande OPEN needs-evidence-kandidaten (`recovery.status === 'OPEN'`); gesloten of afgewezen kandidaten tellen niet mee.
- **Lokale melding bij volgend bezoek:** de hub vergelijkt de lokale volglijst met `/api/database-monitor/parts-watch.json` en toont alleen gemeten overgangen.
- **Overgangen:** eerste koopmogelijkheid (`FIRST_AVAILABILITY`; telt als nieuwe unieke koopmogelijkheid), nieuwe leverancier (`NEW_PROVIDER`), aanvullende aanbieding (`ADDITIONAL_OFFER`) en verlopen of ingetrokken (`EXPIRED`/`WITHDRAWN`). Een nieuwe aanbieding op een al koopbaar onderdeel krijgt `counts_as_new_unique_buyable: false`; voor dezelfde dag/actie/onderdeel/model/markt wordt de lokale melding gededupliceerd.
- **Geen fictieve claims:** de client toont geen prijzen, voorraad, levertermijn of URL's. Het endpoint is read-only, accepteert alleen 11-cijferige onderdeelnummers, is begrensd tot 60 onderdelen en stuurt `X-Robots-Tag: noindex, nofollow`.

## 5. User Demand Intelligence

- **Alleen met toestemming:** telemetrie wordt alleen opgenomen na expliciete cookie-toestemming; zonder toestemming antwoordt `/api/telemetry/event` met `recorded: false` en wordt niets opgeslagen. Testverkeer (`is_test`), bots en automatisering worden uitgesloten.
- **Minimale gegevens:** per dag/actie/onderdeel/model/markt; alleen canoniek onderdeelnummer, model-ID, markt, actieaantal en aanwezigheid van een koopmogelijkheid. Serienummers, notities, dossierinhoud en e-mail worden niet geaccepteerd of opgeslagen.
- **Dedupe:** lokaal per dag/actie/onderdeel/model/markt en server-side via een deterministisch `event_id` (`p137_<sha256(first32)>` over `rawType|day|part|model|market|action_context`) in de bestaande `INSERT OR IGNORE`.
- **Integratie:** `UserDemandSignal.js` levert een genormaliseerde score; `rankFirstBuyQueue` en `buildCommercialWorkqueue` gebruiken die als begrensde extra prioriteit na dekking (geen kooplink / geen DE-optie) en vóór GSC/model-tiebreakers. Bestaande tiers, kandidaten en queue blijven ongewijzigd; zonder echte vraag verandert de volgorde niet. Er is geen aparte queue of tweede beslismodel.
- **Gemeten productiestand na deploy (08:23Z):** status `NO_PRODUCTION_DEMAND_YET`; 3 kandidaat-rijen beschouwd die als onbekend/ongeldig zijn overgeslagen; 0 gededupliceerde signalen, 0 unieke onderdelen, 0 overlap met de 808 unieke OPEN needs-evidence-onderdelen. Geen verzonnen vraag.

## 6. Activation-First en bestaande werkvoorraden

- **Bestaande werkvoorraad:** `data/affiliate/needs_evidence_candidates.json` bevat 2.005 items: 1.344 `OPEN` (808 unieke onderdelen), 606 met bestaand bewijs en 55 `REJECTED`. Alleen OPEN staat op `NEEDS_EVIDENCE`; bestaande bewijsstatus wordt nooit verlaagd en `REJECTED` blijft gereserveerd voor aantoonbare fouten.
- **Read-only prioritering:** `scripts/phase137_demand_priority.mjs` combineert de OPEN-werkvoorraad met het gemeten demand-signaal en schrijft `output/phase137/demand_priority_report.json`; het maakt 0 netwerkcalls naar marktplaatsen en voegt geen queue toe.
- **Live uitvoering:** de bestaande runner `scripts/phase132_ebay_acquisition.mjs` is na de quotumreset van 08:00Z aangeroepen met `--out-dir output/phase137_live --size 8 --batch 1 --reserve 300 --max-calls 36 --max-enrich 1`. Het gemeten Browse-quotum bleef 110 remaining (reset 2026-12-24T08:00Z), onder de bestaande veiligheidsreserve. De run stopte direct met `QUOTA_RESERVE_REACHED`: **0 calls, 0 onderzochte onderdelen, 0 nieuwe aanbiedingen, 0 activaties**. Bewijs: `output/phase137_live/ebay_acquisition.json`, `quota_before_acquisition.json`, `quota_after_acquisition.json`, `batches/batch_01.json`.
- **Geen versoepeling:** Two-Gate, productie-first admission, marktplaatslimieten en kill-switches zijn niet aangepast. Bol.com is niet geactiveerd.

## 7. Smart Maintenance & `.ics`

- **Persoonlijke taken:** taak toevoegen met label, geplande datum en optionele machine; status open/afgerond, afgerond werk met kosten in euro, totale kosten, openstaande onderdelen en history; verwijderen en lokaal bewaren onder `stihl_machinegarage_personal_tasks_v1`.
- **Bestaande `.ics`-export:** `buildPersonalTasksIcs` exporteert openstaande persoonlijke taken lokaal als `.ics`; inhoud bevat geen serienummer, notitie, affiliatelink of URL. De bestaande Machinegarage-agenda-export blijft werken.
- **Geen verzonnen intervallen:** taken dragen `source: 'USER_PLANNED'`, `official_interval: false` en de zichtbare tekst `Eigen herinnering – geen officieel interval` / `Kein offizielles STIHL-Wartungsintervall`. Alleen model- en fitmentgegevens worden gebruikt.

## 8. E-mailarchitectuur (alleen ontwerp)

- In `src/passport/MachineGarage.js` zijn `MACHINEGARAGE_EMAIL_MESSAGE_CLASSES`, `MACHINEGARAGE_EMAIL_RETENTION_POLICY` en `describeEmailReminderArchitecture()` / `describeEmailReminderPolicy()` uitgewerkt: scheiding tussen service-herinneringen en commerciële berichten, aparte toestemming per doel, intrekking, uitschrijving, bewaartermijnen, verwijdering en minimale opslag.
- **Niet actief:** `enabled: false`, `provider_configured: false`, `sending_enabled: false`; er is geen provider, geen verzending en geen e-mailadresinvoer. De hub toont `data-reminder-email-status="not-active"`. Lokale herinneringen en `.ics` blijven volledig bruikbaar.

## 9. Database Monitor

- Nieuwe sectie `#machinegarage-user-demand-monitor` in `/database-monitor/` met Machinegarage-gebruik, onderdelen/watch-tellers, User Demand, vraag-naar-activatie/conversie en een top-tabel van gededupliceerde vraag.
- Nieuwe `machinegarage_usage`-velden in `analytics-summary.json`: `parts_saved`, `parts_watched`, `watch_first_availability`, `watch_offers`, `maintenance_completed`, `returning_visitors`; `user_demand_intelligence` met status, totalen, per markt/model/onderdeel en veilige beperkingen.
- Ontbrekende of niet-waarneembare waarden worden expliciet `NOT_MEASURED` of `NOT_OBSERVABLE` getoond; er worden geen testdata of persoonsgegevens opgenomen.
- **Gemeten productiestand (08:23Z):** `parts_saved 0`, `parts_watched 0`, `watch_first_availability 0`, `watch_offers 0`, `maintenance_completed 0`, `calendar_exports 0`, `returning_visitors 3`; demand `NO_PRODUCTION_DEMAND_YET` met 0 signalen; `analytics-summary` toont `user_demand_intelligence`; `parts-watch.json` voor `00000071900` in markt NL: `available: true`, `offer_count: 1`, `status: AVAILABLE`, `needs_evidence: false`.

## 10. Leveranciersvoorbereiding

- `SupplierFeedAdapter.js` bevat een capability-overzicht (`SUPPLIER_ADAPTER_CAPABILITIES`) en een uitbreidbare programma-entry voor Amazon, eBay, Bol.com en Simon-Profi-Technik via Awin e.a.; bestaande adapters zijn niet geactiveerd of gewijzigd.
- **Bol.com:** entry `bol_com_site_1573864`, affiliate Site ID `1573864`, accountstatus `NIEUW`, programmastatus `NEEDS_AUTHORIZATION`, `authorized: false`, zonder URL, credentials, feed of deeplink. API-/feedtoegang is onbevestigd en niet gebruikt; 0 Bol-aanbiedingen, 0 links en 0 activaties.

## 11. UX, SEO, privacy en prestaties

- **Mobile-first en huisstijl:** bestaande donkere huisstijl en Tailwind-componenten; alle nieuwe knoppen hebben minimaal 44 px touchhoogte; desktop 1280/1440, mobiel 360 en 390 gecontroleerd zonder horizontale overflow (0 px gemeten).
- **Koopknopvolgorde:** de bestaande directe koopknoppen staan nog steeds direct onder de onderdeelkop; de nieuwe bewaar/volg-sectie staat erna. `phase79b` en de volledige CI zijn groen.
- **Privacy/trust:** geen registratie, geen pop-ups, geen e-mailinvoer, geen tracking zonder toestemming, geen echte affiliatelinks geopend in tests; `parts-watch.json` is `noindex, nofollow`; canonicals van NL-hub (`/stihl-paspoort/`), DE-hub (`/de/maschinenpass/`) en bestaande sitemaps zijn ongewijzigd.
- **Prestatiemeting (3× `curl` per route, productie 08:23Z):**

| Route | HTTP | TTFB (3 metingen) | Totale tijd |
| --- | --- | --- | --- |
| `/stihl-paspoort/` (NL-hub) | 200 | 0,10 / 0,12 / 0,19 s | 0,13 / 0,15 / 0,21 s |
| `/de/meine-maschinen/` (DE-hub) | 200 | 0,21 / 0,25 / 0,72 s | 0,23 / 0,27 / 0,74 s |
| `/kettingzagen/ms-261/onderdelen/` | 200 | 0,24 / 0,29 / 0,38 s | 0,27 / 0,32 / 0,41 s |
| `/onderdeelnummer/00000071900/` | 200 | 0,08 / 0,09 / 0,11 s | 0,09 / 0,09 / 0,11 s |
| `/api/database-monitor/parts-watch.json?market=NL&parts=00000071900` | 200 | 0,06 / 0,08 / 0,09 s | 0,06 / 0,08 / 0,09 s |
| `/api/database-monitor/analytics-summary.json` | 200 | 0,14 / 0,16 / 2,18 s (eerste na deploy) | 0,14 / 0,16 / 2,18 s |

## 12. Validatie en tests

| Controle | Resultaat |
| --- | --- |
| `npm run test:gate` (Stage A consistentie + Stage B affiliate quality gate/Two-Gate) | groen |
| `env -u DATABASE_PATH node tests/phase137_smart_maintenance.test.js` | groen, 2× herhaald: `PHASE137_CONTRACT_TESTS_OK` |
| `tests/e2e/phase137_smart_maintenance.spec.js` (NL/DE, desktop, mobiel 360/390) | 5/5 groen |
| Bestaande E2E `phase136_machinegarage.spec.js` / `phase135_clarity_ux.spec.js` / `de_international_parity.spec.js` | 2/2, 12/12 en 5/5 groen |
| Regressies `phase79b_amazon_buy_buttons`, `phase86_1_affiliate_click_recovery`, `de6_international_seo`, `de_international_parity`, `wave10e_growth_priority`, `phase131a_supplier_adapter`, `phase133_always_on_growth`, `phase136_machinegarage` | groen |
| GitHub Actions CI run `51283893747` | 10/10 groen: `quality-gate`, 6× `node-contract-shard`, `node-contract-tests`, `trust-audit`, `browser-e2e` |

Eerste CI-run (`51282002901`, commit `d49b47c7`) legde drie reële regressies bloot die daarna zijn gerepareerd: koopknopafstand op de onderdeelpagina (bewaar/volg-sectie verplaatst), 36 px touchhoogte op Duitse onderdelenlijsten (verhoogd naar 44 px) en de e2e-gate-eis voor de nieuwe Playwright-spec (mobiele test gebruikt nu de gedeelde fixture). De herziene run op `7b8c151b` was volledig groen.

De contracttests dekken: bewaren/dedupe/compatibiliteit, statussen, back-up/import/verwijdering, watch-overgangen (eerste aanbieding, nieuwe leverancier, extra aanbieding telt niet als nieuwe unieke koopmogelijkheid, verlopen), demand-privacy/dedupe/bots/test, prioriteitsintegratie, taken/kosten/ICS/e-mailarchitectuur, Bol-adapter, NL/DE SSR, analytics voor/na toestemming, `parts-watch.json` (read-only, `noindex`, begrensd, geen URL's) en de monitor-sectie. Alle tests gebruiken uitsluitend synthetische dossiers/nummers en openen geen echte affiliatelinks.

## 13. Productie-uitrol en verificatie

- **Squash-merge:** PR #483 → `d7ac6bfeb9e0c26844b7e1ac2abd70fd2ac618d7`.
- **Render-deploy:** live om 2026-12-23T08:21:39Z; `/api/version` = `d7ac6bfeb9e0c26844b7e1ac2abd70fd2ac618d7`, environment `production`, database connected/persistent, analytics schema 4.
- **Live verificatie:** 2026-12-23T08:22:52Z, `overall_passed: true`, **18/18** controles (`scripts/phase137_production_verify.mjs`, bewijs `output/phase137/production/production_verification.json`): hub-secties NL/DE, canonicals, geen e-mailinvoer, knoppen op NL/DE modelonderdelen en NL-onderdeelpagina, nieuwe statische modules (PSL/controls 200, server-only demand-module 404), `parts-watch.json` read-only/noindex, Database Monitor-sectie, analytics-velden en User Demand-status, ongewijzigde buyable-snapshot, live opslaan/volgen op NL desktop, live opslaan op DE mobiel 390, NL mobiel 360 zonder overflow, 0 page errors, 0 pop-ups, 0 telemetrie vóór toestemming.
- **Voor/na (gemeten):**

| Meting | Voor (08:04Z, `c423b613`) | Na (08:23Z, `d7ac6bfe`) |
| --- | --- | --- |
| ACTIVE-aanbiedingen | 18.409 (Amazon 3.600 / eBay 14.809) | 18.409 (Amazon 3.600 / eBay 14.809) — ongewijzigd |
| Unieke koopbare onderdelen | 8.227 (NL 7.691 / DE 4.318) | 8.227 (NL 7.691 / DE 4.318) — ongewijzigd |
| Analytics totaal / productie-events | 653.250 / 653.239 | 653.315 / 653.304 (11 test/bot) |
| Echte affiliatekliks | 2.897 | 2.897 — ongewijzigd |
| `machinegarage_usage` | 8 bestaande tellers, alle 0 | nieuwe tellers aanwezig; `parts_saved/watch/maintenance 0`, `returning_visitors 3` |
| User Demand | niet aanwezig | `NO_PRODUCTION_DEMAND_YET`; 0 signalen; 3 ongeldige/onbekende rijen overgeslagen |
| Live eBay-calls | n.v.t. | 0 (`QUOTA_RESERVE_REACHED`, 110 remaining < reserve) |

- **Screenshots lokaal** (`output/phase137/screenshots/`): 11 bestanden voor NL/DE desktop en mobiel 360/390 (modelonderdelen, onderdeelnummerpagina, hub met bewaarde onderdelen, watchlist, taken en historie).
- **Screenshots productie** (`output/phase137/production/`): `live-nl-desktop-model-parts-save-watch.png`, `live-nl-desktop-hub-parts-watch.png`, `live-de-mobile-390-hub-parts-watch.png`, `live-nl-mobile-360-hub-parts-watch.png`.

![NL desktop hub met onderdelenlijst, Parts Watch en taken](output/phase137/screenshots/nl-desktop-hub-parts-watch-tasks.png)

![NL mobiel 390 hub](output/phase137/screenshots/nl-mobile-390-hub-parts-watch-tasks.png)

![DE desktop hub](output/phase137/screenshots/de-desktop-hub-parts-watch-tasks.png)

![NL onderdeelnummerpagina met bewaar- en volgknop](output/phase137/screenshots/nl-desktop-part-detail-save.png)

## 14. Openstaande blokkades en vervolg

| # | Blokkade / beperking | Gevolg | Eigenaar / vervolg |
| --- | --- | --- | --- |
| 1 | eBay Browse-quotum 110 remaining, onder de bestaande veiligheidsreserve (120/300); reset 2026-12-24T08:00Z | 0 live calls en 0 nieuwe activaties in Fase 137; 1.344 OPEN needs-evidence / 808 unieke onderdelen blijven klaar | Agent 1 na volgende quotumcontrole, met bestaande runner en reserve |
| 2 | Bol.com API-/feedtoegang onbevestigd; account `NIEUW`, site-ID `1573864`, status `NEEDS_AUTHORIZATION` | geen Bol-aanbiedingen, links of activaties; adapter-entry staat klaar | eigenaar (toestemming/feed/credentials), daarna bestaande importketen |
| 3 | Geen echte productievraag voor nieuwe User Demand-events (0 gededupliceerde signalen; 3 ongeldige/onbekende rijen) | demand-prioritering blijft neutraal; bestaande volgorde ongewijzigd | vanzelf meten na echte bezoekersacties met toestemming |
| 4 | E-mailherinneringen zijn ontworpen maar niet actief (geen provider, verzending of registratie) | alleen lokale taken en `.ics` beschikbaar | eigenaar (provider/toestemming), daarna implementatie |
| 5 | Bestaande blokkades B1–B7 en B10/B12/B13/B15/B16 uit `docs/AGENT_COORDINATION.md` | ongewijzigd van kracht; niet door deze fase opgelost | bestaande eigenaren |
