# Centraal release- en mergeprotocol

Vastgesteld op 7 december 2026 naar aanleiding van de Wave 3-release (PR #239).
Geldt voor elke wijziging op `main` van `gel2701/stihl-decoder`.

## Waarom dit protocol

De ruleset op `main` (id `24070855`) eist drie verplichte statuschecks
(`node-contract-tests`, `browser-e2e`, `trust-audit`) **en** een up-to-date
branch (`strict_required_status_checks_policy: true`). Daardoor maakt elke
merge op `main` alle andere open PR's "behind"; elke agent die zijn branch
bijwerkt, start een nieuwe CI-ronde op alle PR's. Bij parallel werk ontstaat zo
een cyclus van rebases en CI-runs waarin niemand meer vooraan staat.

## GitHub Merge Queue: niet beschikbaar

GitHub merge queue is alleen beschikbaar voor publieke repositories die eigendom
zijn van een **organisatie**, en voor private repositories van organisaties op
GitHub Enterprise Cloud. `gel2701/stihl-decoder` is een publieke repository van
een **persoonlijk account** (`owner.type: User`). Merge queue is hier dus niet te
activeren; de ruleset bevat ook geen `merge_queue`-regel.

Zou het repository later naar een organisatie verhuizen, dan is de voorbereiding:

1. `merge_group` toevoegen aan elke workflow die een verplichte check levert
   (`on: merge_group: types: [checks_requested], branches: [main]`);
2. in de ruleset de merge queue aanzetten met dezelfde drie verplichte checks en
   squash als merge-methode;
3. `strict_required_status_checks_policy` kan daarna uit, want de queue test
   tegen de nieuwste `main` plus de PR's die al in de wachtrij staan.

Tot die tijd geldt het protocol hieronder.

## Rollen

- **Releasecoördinator (één tegelijk).** De enige die `main` laat bijwerken en
  die de squash-merge uitvoert. Er is nooit meer dan één coördinator actief.
- **Agents.** Ontwikkelen, testen en bereiden PR's voor op hun eigen
  featurebranch. Zij mergen niet en forceren geen branch-updates op andermans
  PR's.

## Statussen van een PR in de wachtrij

| Status | Betekenis | Wie zet hem |
| --- | --- | --- |
| `PREPARED` | Branch gepusht, PR aangemaakt, nog geen groene CI | agent |
| `GREEN` | Alle drie verplichte checks groen op de huidige head | agent |
| `QUEUED` | Aangemeld bij de coördinator; volgorde = prioriteit, dan FIFO | coördinator |
| `HEAD` | Enige PR die op dit moment zijn branch mag bijwerken en mergen | coördinator |
| `MERGING` | Squash-merge uitgevoerd, deploy loopt | coördinator |
| `VERIFIED` | Productie gecontroleerd na de deploy | coördinator |

## Procedure per release

1. De agent levert een PR met groene CI en meldt hem aan als `QUEUED`.
2. De coördinator kiest de PR met de hoogste prioriteit (expliciete
   owner-opdracht gaat voor; anders FIFO op het moment van `GREEN`).
3. Alleen die PR wordt `HEAD`: branch bijwerken met `main`, wachten tot de drie
   verplichte checks groen zijn op de nieuwe head. Andere PR's blijven
   onaangeroerd; zij rebasen pas als zij `HEAD` worden.
4. Squash-merge met de verwachte head-SHA. Geen merge-commit, geen rebase-merge,
   geen force push, geen directe push naar `main`, geen auto-merge.
5. Na de merge: Render-deploy afwachten (auto-deploy vanaf `main`, circa twee
   minuten) en productie valideren met de bestaande controles
   (`node scripts/de4_production_verification.mjs`, launch-readiness en een
   HTTP-controle van de gewijzigde route).
6. Pas na `VERIFIED` wordt de volgende PR `HEAD`. Mislukt de deploy of de
   productiecontrole, dan gaat de release terug naar de agent en staat de
   wachtrij stil tot dat is opgelost.

## Vaste regels

- Branch protection, verplichte checks, trust-audit en affiliatevoorwaarden
  blijven ongewijzigd; dit protocol versoepelt niets.
- Geen enkele agent verhoogt zijn rechten, zet checks uit of slaat een check
  over om sneller te mergen.
- Een PR die niet groen is, is niet `QUEUED`; "later fixen" bestaat niet.
- Een PR die langer dan één release in de wachtrij staat, wordt door de eigenaar
  van de branch bijgewerkt zodra hij `HEAD` is; tussentijds rebasen is
  toegestaan maar levert geen nieuwe CI-claim op de wachtrijpositie.
- Bij een noodgeval (productie stuk) mag de coördinator één hotfix-PR voordringen;
  dat wordt in het releaselog vastgelegd.

## Vereenvoudigde release- en testprocedure (verplicht voor alle agents)

Om dubbele CI-runs en onnodige lokale volledige testsuites (181 suites / volledige trust-audit / volledige Playwright) te voorkomen, hanteren **alle** STIHLDecoder-agents (Amazon, eBay, SEO, Duitse markt en technisch beheer):

1. **Wijziging implementeren** op een eigen featurebranch vanaf actueel `main`.
2. **Alleen gerichte lokale tests** (streef naar 30–90 seconden):
   - syntaxcontroles (`node --check`), `git diff --check` en snelle quality gate (`npm run test:gate`);
   - uitsluitend relevante unit-/regressietests voor de gewijzigde modules en gerichte Playwright-specs voor gewijzigde UI-flows;
   - bij een mislukking: eerst alleen de falende test en direct gerelateerde suites opnieuw draaien — **nooit** routinematig alle ~181 suites lokaal herhalen naast GitHub CI.
3. **Commit en push** naar de featurebranch.
4. **Eén volledige GitHub Actions CI-controle** op de actuele mergekandidaat:
   - `ci.yml` triggert op `pull_request` (naar `main`), `push` op `main`, `merge_group` en `workflow_dispatch`, met `concurrency` (`cancel-in-progress: true` voor achterhaalde feature-/PR-runs, `false` op `main`) zodat push + PR geen dubbele CI-runs veroorzaken;
   - `node-contract-tests` verdeelt alle 181 suites deterministisch over 6 parallelle runners (`node-contract-shard`) en valideert via één overkoepelende aggregatiecheck dat 100% van alle 181 suites groen is uitgevoerd zonder ontbrekende of overgeslagen tests.
5. **Gecoördineerde merge** (`HEAD`-check met `main`, squash-merge, nooit auto-merge op ongeteste heads, geen Codex Review).
6. **Live productie-smoketest** van de gewijzigde functionaliteit direct na de Render-deploy.

## Releaselog

Elke release noteert: PR-nummer, head-SHA vóór merge, squash-SHA op `main`,
uitkomst van de productiecontrole en de eerstvolgende PR die `HEAD` wordt.

- 2026-12-19 00:49Z — PR #447 (Affiliate click recovery), head `97a6bb5476101caa9123bd4e9a32b9172cd3e58b`, squash `aced3a04c9a62469b19e94ded69e1f5ed16807e2`; CI 10/10 groen; productiecontrole na Render-deploy loopt.
- 2026-12-20 01:39Z — PR #451 (Site-audit: responsive UI, toegankelijkheid, SEO), head `f1312211e47362b9acbe45cb94df6c7728eb65e0`, squash `428b49687685f9b446d0f783f31f7fef7cbfba67`; CI 10/10 groen; productie `428b4968` (deploy 01:39:33Z) 22/23 controles groen; `/og-image.png` gaf 404 en is hersteld in PR #453 (eerstvolgende HEAD).
- 2026-12-20 01:51Z — PR #453 (og-image als publiek rootbestand), head `03b00913598cc5cef2fcad0468f4e05a568a5699`, squash `bb53cd43a8a5be7a4c640b3c0e81b19d288acd23`; CI 10/10 groen; productie `bb53cd43` (deploy 01:51:17Z) 23/23 eigen controles groen en `de4_production_verification` 62/62 met `DE_INDEX_APPROVED=true`; geen volgende open PR.
- 2026-12-20 02:10Z — PR #452 (Fase 128 Affiliate Attribution & Revenue Recovery), head `3cf907ce0c21676b767c5a687e6ba907ad8c3973`, squash `617e9ea25940a6ee479ebd3d2d90d548cecfaa0b`; CI 10/10 groen (run `50568024401`); productie `617e9ea` deploy 02:09:36Z, `/api/version` production met database connected/persistent en `analytics_schema_ready: true` (schema 4); audit 40/41 HTTP 200 (1 bekende 404), 1.076/1.076 ankers geattribueerd, volledige telemetrie zonder 100k-cap; volgende PR #455 (HEAD).
- 2026-12-20 02:23Z — PR #455 (volledige modelconversierijen zonder top-60-cap), head `5281439747686d91612ed0d5dc9996e1393be23a`, squash `ddf9369ba08111917be510d417f23b979e62a056`; CI 10/10 groen (run `50569289533`); productie `ddf9369` deploy waargenomen 02:22:13Z: `/api/version` production, database connected/persistent/`analytics_schema_ready: true` schema 4, homepage HTTP 200, `buyable-parts.json` 17.529 ACTIVE/7.777 unieke koopbare onderdelen, `analytics-summary.json` 496.328 rijen = db_row_count met volledige read en 652 modelrijen, eindaudit 02:22:48Z 1.076/1.076 geattribueerd en 854 badges; resterende blokkades: officiële Amazon/eBay/GSC-data en onbekende rapportageperiode 17 dec; volgende PR: docs-PR met rapport en registratie.
- 2026-12-20 14:41Z — PR #457 (Site-audit follow-up: lange lijsten, CSP, cache, redirect), head `efdac57a17931be1f5acf1b5fb23bde04fd6cc98`, squash `412e2d6a8191fad7cf4298c539353efe52a0ddb9`; CI 10/10 groen; productie `412e2d6a` deploy 14:40:06Z: enforcing `content-security-policy` aanwezig en Report-Only afwezig, geversioneerde CSS `?v=8028ad84d907` met 1 jaar `immutable`, onversioneerde CSS 24 uur, `<details>`-inklapping live op categorie/modelonderdelen/DE/onderdeel/hub (HTTP 200), `/api/version` production met database connected/persistent en analytics_schema_ready schema 4, `de4_production_verification` 62/62 met `DE_INDEX_APPROVED=true`, launch-readiness exit 0 met alleen bestaande `DE_INDEX_APPROVED=false`-blokkade zonder env; `https://stihldecoder.nl` en `http://www.stihldecoder.nl` gaan in 1 hop naar `https://www.stihldecoder.nl`, maar `http://stihldecoder.nl/` blijft 2 hops (edge → https apex → www) en vereist een Render/Cloudflare-edge-regel; volgende PR: docs-registratie (HEAD).
- 2026-12-20 17:50Z — PR #459 (Fase 129 Affiliate Growth, Performance & Infrastructure), head `53ced69b26b246071edf674be036f05fe26388a3`, squash `10b4c6bf9c3f11e0bbcab9c29233649484252a40`; CI 10/10 groen (run `50657121636`); productie `10b4c6bf` deploy waargenomen 17:38:51Z: `/api/version` production met database connected/persistent en `analytics_schema_ready: true` schema 4, 17.539 ACTIVE / 7.787 unieke koopbare onderdelen (10 nieuwe eBay: 1 NL + 9 DE; GSC-prioriteit zonder kooplink 471→461), 10/10 nieuwe onderdeelpagina's HTTP 200 met itemlink/campid/mkrid/customid/marktplaatsmarkering, attributie-audit 1.076/1.076 (40/41 HTTP 200, 1 bekende 404), `analytics-summary.json` 547.943 rijen = db_row_count met SQL-aggregatie, 2.889 clickdetailrijen, 652 modelrijen en alle kliktotalen exact gelijk (steady 1,71–4,36 s, cache-hit 0,30 s; eerste call na deploy 8,09 s), `de4_production_verification` 62/62 en launch-readiness exit 0 met `DE_INDEX_APPROVED=true`; redirect `http://stihldecoder.nl/` blijft 2 hops en is als enige onderdeel geblokkeerd op edge-toegang; volgende PR: docs-/rapportregistratie (HEAD).
- 2026-12-20 22:05Z — PR #463 (Fase 131 High-Volume Growth, Evidence Recovery & NL Expansion), head `a9fdbdcfe5dfa661c0f68d5b89697ebbe896e3da`, squash `1cc5130a4374d1c7c89ba4b08edc619241d6c6b9`; CI 10/10 groen; productie `1cc5130a` live vanaf 21:58:42Z: `/api/version` production, 18.142 ACTIVE / 8.022 unieke koopbare onderdelen (+11), NL 7.670 (+2), DE 4.129 (+13), Amazon 3.600 ongewijzigd, eBay 14.542 (+235); 272 add-only aanbiedingen geïmporteerd (261 bestaande kansen + 11 Priority D), 248/248 productiepagina's geslaagd, 272/272 aanbiedingen gedekt (270 zichtbaar, 2 zelfde-verkoper-equivalent onderdrukt), 12/13 eerdere niet-zichtbare ACTIVE nu zichtbaar, 0 affiliatelinks geopend; quotum 240→120 remaining (limiet 5.000, reset 2026-12-21T08:00Z, reserve 120 gehandhaafd, 0× 429); volgende PR: docs-/rapportregistratie (HEAD).
- 2026-12-20 23:25Z — PR #465 (Fase 132 Knowledge Recovery & High-Volume Affiliate Expansion), head `f3e90667d1bd90a1ec6b8fef8239067147f47e75`, squash `7d72c80a4f9e7a9ec7d68ae77c46ca622b1d01bd`; CI 10/10 groen; productie `7d72c80a` live vanaf 23:08:36Z (hercontrole op `df66c39a` na PR #466 geslaagd): `/api/version` production, 18.142→18.156 ACTIVE (+14), eBay 14.542→14.556, Amazon 3.600 ongewijzigd, unieke koopbare 8.022, NL 7.670, DE 4.129, GSC-top500 zonder kooplink 319, NEEDS_EVIDENCE 1.091, indexeerbaar 3.843; 14 extra eBay-alternatieven add-only geïmporteerd (13 NL/1 DE; archief 12.031→12.045; 0 nieuwe unieke onderdelen); cloud-kennisbank geladen (15/15 brondocumenten, 4.749 records/1.109 onderdelen) met 0 nieuwe ACCEPT voor 1.091 ledger + 321 live REVIEW + 13 checkpoint-REVIEW; live Browse-quotum 120 remaining = reserve 120 → 0 calls, 0 live onderzochte onderdelen, 1.014-checkpoint-wachtrij klaar voor reset 2026-12-21T08:00Z; SEO Wave 7 3.000/3.000, 76 inhoudsgeldige onderdelen door cohortplafond geblokkeerd, 22 zonder fitment, geen gate/plafond gewijzigd; productieverificatie 14/14 pagina's geslaagd, 14/14 aanbiedingen zichtbaar, 65 eBay-ankers 0 fouten, 8.022/8.022 baseline behouden, 0 affiliatelinks geopend; volgende PR: docs-/rapportregistratie (HEAD).
- 2026-12-21 00:10Z — Fase 133 (High-Volume Affiliate Activation & Continuous Growth), branch `phase133-high-volume-execution`, PR #470 (rapport, auditbewijs, read-only productieverificatie; geen frontend/koopknop-/registerwijziging). Live Browse-quotum 00:00:56Z: 120 remaining (4.880/5.000, reset 2026-12-21T08:00Z, reserve 120, 0× 429) → bestaande runner `batch_01` gestopt met `QUOTA_RESERVE_REACHED`: 0 calls, 0 onderzochte onderdelen, 1.014/1.014 checkpoints open. Offline ACCEPT-scan 0 nieuwe onverwerkte ACCEPT; gerichte bewijscontrole 1.091 ledger/321 live REVIEW/13 checkpoint-REVIEW: 0 ACCEPT/REJECTED, alles NEEDS_EVIDENCE. Amazon scheduler aan, activatie uit, 663 cycli (nieuwe-dagcyclus 00:13:50Z: batch 5, 5 DISCOVERED→NEEDS_EVIDENCE), 9.027 kandidaten (7.623 DISCOVERED/1.037 NEEDS/0 READY/154 ACTIVE/198 ALREADY_ACTIVE/15 REJECTED), 0 nieuwe ACTIVE/ASIN's; archiefaudit 318 READY allemaal gedekt (0 nieuw wachtend); 352 unieke owner-releasekandidaten = 198 baseline + 154 overlay ACTIVE (0 ongebruikt). Productie vóór merge: 18.156 ACTIVE (Amazon 3.600: NL 1.638/DE 1.962; eBay 14.556), 8.022 unieke koopbare onderdelen, NL 7.670, DE 4.129, GSC 319, NEEDS 1.091, archief 12.045; geen affiliatelinks geopend.
- 2026-12-21 00:28Z — PR #470 (Fase 133), head `36f5bd0d1c644355f2afe227dacdfce0f2cd40fc`, CI 10/10 groen (run `50699901495`), squash `7ccb5607274cca4487e5d9abdbfa6fd1efab228a`; productie live waargenomen 00:27:33Z. Read-only verificatie na deploy 00:28:03Z geslaagd (`overall_passed: true`, 0 failures): `/api/version` commit `7ccb5607`, environment production, database connected/persistent schema 4; 18.156 ACTIVE (Amazon 3.600: NL 1.638/DE 1.962; eBay 14.556), 8.022 unieke koopbare onderdelen, NL 7.670, DE 4.129, delta 0; 8.022/8.022 baseline-onderdelen behouden; coverage buyable gelijk; sitemaps 3.843 NL / 2.388 DE onderdeelpagina's; 3/3 steekproefpagina's HTTP 200 met onderdeelnummer en buy-anchor; Amazon-status HTTP 200 (scheduler aan, activatie uit, 0 nieuwe ACTIVE/ASIN's); 0 affiliatelinks geopend; geen frontend-/koopknop-/registerwijziging; open PR's van andere agents (#469, #471) niet aangeraakt. Volgende PR: docs-registratie (HEAD).
- 2026-12-22 21:17Z — PR #476 (Fase 134 LIVE eBay Acquisition & Production Activation), branch `freebuff/phase134-live-ebay`, head `1535a05b1638220f78dee4047c462b1d15fb47a2`, CI 10/10 groen, squash `7c33a7c5584916dc66701d35f366c6d05e2b99da`; productie `7c33a7c5` live 21:14:54Z: `/api/version` production, database connected/persistent schema 4; 18.156→18.409 ACTIVE (+253 eBay), Amazon 3.600 ongewijzigd, unieke koopbare onderdelen 8.022→8.227 (+205), NL 7.670→7.691 (+21), DE 4.129→4.318 (+189), GSC 319 ongewijzigd; 253 add-only ACTIVE geïmporteerd (archief 12.045→12.298; 10 duplicaten), 812/1.014 checkpoints afgerond, 84 REVIEW-onderdelen/317 kandidaten centraal geregistreerd (NEEDS_EVIDENCE 1.091→1.344); live run 3.595 calls (quotum 3.700→140, reset 2026-12-23T08:00Z, reserve 120, 0× 429); read-only verificatie 21:16:26Z `overall_passed: true`: 210/210 pagina's, 256/256 items zichtbaar, 281 ankers met 0 fouten, 8.022/8.022 baseline behouden, sitemaps NL 3.843 / DE 2.389, Amazon scheduler aan/activatie uit; volgende PR: docs-/rapportregistratie (HEAD).
- 2026-12-21 00:33Z — PR #469 (Fase 133 Always-On Affiliate Growth & Multi-Source Expansion), head `237797e132fb3fcd50cdc63761f42a0a7df29202`, squash `2babdc99378eaa0c080c899001d516a0d870ca26`; CI 10/10 groen na merge met `main` (#470 `7ccb5607`); productie `2babdc99` live 00:36:50Z: `/api/version` production, database connected/persistent, schema 4; 18.156 ACTIVE (Amazon 3.600 / eBay 14.556), 8.022 unieke koopbare onderdelen (NL 7.670 / DE 4.129), 8.022/8.022 baseline behouden, sitemaps 3.843 NL / 2.388 DE; nieuwe titel/meta zichtbaar op `00006421239`; `de4_production_verification` 62/62 en `de3_launch_readiness` 56/56 (exit 0) met `DE_INDEX_APPROVED=true`; 0 eBay-calls (quotum 120 = reserve 120), 0 Amazon-activaties, 1.014 open checkpoints; volgende PR: docs-registratie (HEAD).
- 2026-12-22 22:05Z — Fase 135 (Clarity UX Recovery & Conversion Optimization), branch `phase135-clarity-ux` vanaf `bed99df3` (gesynchroniseerd met `main` `0d6a7192`), PR in voorbereiding. Lokaal gevalideerd: nieuwe contract-suite `tests/phase135_clarity_ux.test.js` 6/6 (opgenomen in `currentProductionSuites`), nieuwe browser-suite `tests/e2e/phase135_clarity_ux.spec.js` 12/12 (incl. mobiel 360/390px en privacy/SEO/affiliate-controles), `npm run test:gate` groen, `git diff --check` schoon en bestaande DE-/homepage-/passport-/affiliate-contractsuites groen. Geen wijziging aan affiliate-aanbodregisters, engines, Two-Gate, affiliate-URL's/tracking, koopknopteksten/-volgorde, ACTIVE-aanbiedingen of SEO-canonicals. Volgende stap: PR openen, CI 10/10 afwachten, squash-mergen, Render-deploy en live NL/DE-verificatie; daarna rapport en docs-afronding.
- 2026-12-22 22:19Z — PR #478 (Fase 135 Clarity UX Recovery & Conversion Optimization), branch `phase135-clarity-ux`, head `e872742f03a66701fae8ce0ec3262b97ea87c03c`, CI run `51182367708` 10/10 groen (`quality-gate`, 6× `node-contract-shard`, `node-contract-tests` over 198 suites incl. `tests/phase135_clarity_ux.test.js`, `trust-audit`, `browser-e2e`), squash `eca553695ff46124f0d72762244e3f125dfa57cb`; productie `eca55369` live waargenomen 22:16:13Z (`/api/version` environment production, database connected/persistent, analytics schema 4). Live verificatie 22:17Z: mobiel 390×844 machinepaspoort met exacte inline fout in viewport, behouden invoer, `MS 260`-selectie en preview `STIHL MS 260`, geen horizontale overflow; 360/390 px Duitse modelkaart zonder overflow, touchdoelen 44 px; DE variantfallback `nicht als geprüft bestätigt`; DE serienummerfallback `113012345` met leeg modelveld → `/de/modelle/?q=MS+260`; homepage-onderdeelroute `1123 120 1612` → `/onderdeelnummer/11231201612/`; live onderdeelpagina HTTP 200 met behouden canonical en koopankers; `buyable-parts.json` 22:17Z ongewijzigd 18.409 ACTIVE / 8.227 unieke koopbare onderdelen (NL 7.691 / DE 4.318); 0 affiliatelinks geopend; geen wijziging aan affiliate-aanbodregisters, engines, Two-Gate, affiliate-URL's/tracking, koopknopteksten/-volgorde, ACTIVE-aanbiedingen of SEO-canonicals. Rapport `PHASE135_CLARITY_UX_CONVERSION_RECOVERY_REPORT.md` toegevoegd; volgende PR: docs-/rapportregistratie (HEAD).
- 2026-12-22 22:40Z — PR #475 (Fase 135C Microsoft Clarity Production Activation), branch `clarity/production-data-export-20261222`, head `8b0e1fb1e5b2e60628cc94648974ef8a54ea3312`, CI run `51186780939` 10/10 groen (inclusief shard 5/6 en `phase52a_parts_harvester.test.js` Test 35; eerdere fase52a-fout op run `51165906492` was een tijdelijke externe STIHL-bronafwijking, lokaal vers geslaagd en niet gemaskeerd), squash `cfb18e418b0cccad92997bf3386f056ec863418e`; productie `cfb18e41` live waargenomen 22:36:37Z (`/api/version` production, database connected/persistent, schema 4). Eerste echte Clarity-sync 22:36:35.852Z: `GET /api/database-monitor/clarity-summary.json` HTTP 200, `READY`, `MEASURED`, 9/9 metrieken, rolling 72u; 48 sessies (28 bots), 43 unieke gebruikers, dead clicks 14,58%, quickbacks 16,67%, rage 0, scroll 49,38, engagement 66/48; 7 veilige genormaliseerde paden (NL 3/14, DE 4/32 pagina-sessies); recheck 22:37Z zelfde snapshot/history 1; `site_comparison` combineert Clarity, 2.897 first-party affiliateklikken (NL 2.882 / DE 15) en bestaande GSC-query-export zonder individuele koppeling of optelling van overlappende vensters. Live privacy-scan schoon; baseline na deploy ongewijzigd 18.409 ACTIVE (eBay 14.809 / Amazon 3.600) / 8.227 unieke koopbare onderdelen (NL 7.691 / DE 4.318), 0 affiliatelinks geopend; rapport `PHASE135C_CLARITY_PRODUCTION_ACTIVATION_REPORT.md` en bewijs `output/phase135c/**`; volgende PR: docs-/rapportregistratie (HEAD).
- 2026-12-23 00:37Z — PR #481 (Fase 136 Mijn Machinegarage: Production Launch & Customer Retention), branch `freebuff/phase136-machinegarage`, head `661901f5e4f2cae2677f123a98a28e682babf653`, CI run `51208388860` 10/10 groen (`quality-gate`, 6× `node-contract-shard`, `node-contract-tests` over 199 suites incl. `tests/phase136_machinegarage.test.js`, `trust-audit`, `browser-e2e`), squash `845f9ca0b6e9ce5fdd31cf6404a86364b5c4a246`; productie live waargenomen 2026-12-23T00:35:39Z (`/api/version` commit `845f9ca0`, environment production, database connected/persistent, analytics schema 4). Live verificatie 00:36:47Z 21/21 geslaagd: 301 `/mijn-machines` + `/mijn-machines/` (incl. behoud querystring) naar `/stihl-paspoort/`; NL-hub HTTP 200 met garage-overzicht/klantreis/reminder-prep (geen e-mailinvoer) en canonical `/stihl-paspoort/`; DE `/de/meine-maschinen/` HTTP 200 met Duitse teksten en canonical `/de/maschinenpass/`; ingangen in nav, decoderresultaat en model-/onderdelenpagina's NL/DE; live browsers: NL desktop 1440 met 2 lokale machines (21 NL-kooplinks, 0 `.de`, overflow 0, page errors 0), DE mobiel 390 (18 DE-kooplinks, 0 `.nl`, overflow 0, page errors 0), NL mobiel 360 (1 machine, overflow 0); live `.ics`-download zonder serienummer/notitie/affiliatelink/URL. Affiliate-baseline read-only 00:36:35Z ongewijzigd 18.409 ACTIVE (Amazon 3.600 / eBay 14.809) / 8.227 unieke koopbare onderdelen (NL 7.691 / DE 4.318); 0 affiliatelinks geopend; geen wijziging aan affiliate-aanbodregisters, engines, Two-Gate, koopknopbestand/-volgorde, OEM-classificatie, ACTIVE-status of SEO-canonicals; geen Codex Review. Rapport `PHASE136_MACHINEGARAGE_REPORT.md`, bewijs `output/phase136/screenshots/**` en `output/phase136/production/**` (incl. `production_verification.json`), script `scripts/phase136_production_verify.mjs`; volgende PR: docs-/rapportregistratie (HEAD).
- 2026-12-23 08:23Z — PR #483 (Fase 137 Machinegarage Smart Maintenance & Parts Watch), branch `freebuff/phase137-smart-maintenance`, head `7b8c151b2f464fbfb21f2ff73a85fe39defb9331`, CI run `51283893747` 10/10 groen (`quality-gate`, 6× `node-contract-shard`, `node-contract-tests`, `trust-audit`, `browser-e2e`), squash `d7ac6bfeb9e0c26844b7e1ac2abd70fd2ac618d7`; productie live 08:21:39Z, `/api/version` = `d7ac6bfeb9e0c26844b7e1ac2abd70fd2ac618d7`, live verificatie 08:22:52Z 18/18 groen; 18.409 ACTIVE / 8.227 unieke koopbare onderdelen ongewijzigd, 0 live eBay-calls (`QUOTA_RESERVE_REACHED`), User Demand `NO_PRODUCTION_DEMAND_YET`; rapport `PHASE137_MACHINEGARAGE_SMART_MAINTENANCE_REPORT.md`.
- 2026-12-24 01:01Z — PR #487 (Instructievideo zaagketting "Welke zaagketting past op jouw STIHL kettingzaag?"), branch `freebuff/instruction-video-chain`, head `e8442cc4bf62b15169526809e19a4844196dc18d`, CI run `51477231805` 10/10 groen (`quality-gate`, 6× `node-contract-shard`, `node-contract-tests`, `trust-audit`, `browser-e2e`), squash `9186a69eac1703d4da4b57cea9bc08fa1db4556c`; productie live 01:01:00Z (`/api/version` commit `9186a69e`, environment production, database connected/persistent); live HTTP-validatie 10 NL/DE-routes (verwachte triggers/VideoObjects, 0 iframes, CSS), 3 negatieve routes (0 triggers/0 VideoObject), assets 200 (CSS/JS/lokale 1280×720-thumbnail 268.477 bytes) en CSP `frame-src https://www.youtube-nocookie.com`; live browsercontrole NL desktop/mobiel, DE mobiel, NL MS 391 dual video (9:16 + 16:9) en Machinegarage variantbehoud geslaagd (CLS 0, 0 console/page-errors); geen wijziging aan affiliate-registers, Two-Gate, tags, koopknopvolgorde of ACTIVE-status; rapport `CHAIN_INSTRUCTION_VIDEO_INTEGRATION_REPORT.md`.
