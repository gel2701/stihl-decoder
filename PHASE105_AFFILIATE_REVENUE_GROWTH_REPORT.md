# Phase 105 — Affiliate-omzetgroei en conversie-optimalisatie

Datum: 3 december 2026
Repository: `gel2701/stihl-decoder`
Productie: https://www.stihldecoder.nl
Rapportstatus: elk cijfer hieronder is in deze fase gemeten. Wat niet gemeten kon worden staat expliciet als `NOT_MEASURED` of `BLOCKED`; er zijn geen verkoop-, conversie- of omzetcijfers geschat.

---

## 1. Phase 104C afgesloten

| Onderdeel | Waarde |
| --- | --- |
| PR | #211 — Phase 104C: productierelease, automatische GSC-inname en affiliate-dekking |
| Head bij controle | `f9284571eb25ec9e73d7cb8e61e55803ce45eeec` |
| Mergeable / status | `true` / `clean` |
| Verplichte checks op die head | quality-gate, trust-audit, browser-e2e, node-contract-tests — alle vier `success` |
| Merge commit | `f056b80e9bcbed982a7a00eab74814b3810ef342` |
| Productie `/api/version` bij afsluiten 104C | `commit: f056b80e…`, `branch: main`, `environment: production`, database `connected true` / `persistent true` / `schema_version 3` |
| Actuele productie tijdens Phase 105 | `commit: 673d95d…` (main-PR #214, Phase 103 Amazon evidence-to-activation), `branch: main`, `environment: production`, database `connected true` / `persistent true` / `schema_version 3` |
| Base-merge in deze PR-branch | `673d95d…` (PR #214) is na #212 in deze Phase 105-branch gemerged; alle controles zijn daarop opnieuw gedraaid |

De head, mergeable-status en alle vier checks zijn vlak vóór het mergen opnieuw bij GitHub opgehaald; er is niet op een oudere controle vertrouwd. Productie meldde exact de merge commit van 104C. Let op: het `deployed_at`-veld van `/api/version` is de servertijd van het antwoord (`new Date()` in de route), geen deploy-tijdstip; de release wordt daarom uitsluitend via het `commit`-veld vastgesteld.

## 2. Commerciële baseline (officiële Amazon NL-rapportage)

Vastgelegd in `reports/phase105_commercial_baseline.json`, bron: Amazon Associates-dashboard, periode 2 november t/m 1 december 2026.

| Meting | Gerapporteerd | Berekend uit de tellers |
| --- | --- | --- |
| Geregistreerde klikken | 1.913 | — |
| Bestelde artikelen | 2 | — |
| Verzonden artikelen | 2 | — |
| Conversie | 0,10% | 0,1045% (2 / 1.913) |
| Commissie | €3,54 | — |
| Commissie per artikel | €1,77 | €1,77 (3,54 / 2) |
| Commissie per klik | niet gerapporteerd | €0,001851 (3,54 / 1.913) |

Amazon Duitsland en eBay zijn **niet** gemeten: `NOT_MEASURED`. Er zijn geen verkoopgegevens verzonnen en geen aannames over andere marketplaces gedaan.

## 3. Affiliate-verkeersintegriteit: 1.913 marketplaceklikken versus 143 organische klikken

De twee getallen komen uit verschillende systemen en perioden en meten niet hetzelfde:

- **1.913** is het aantal klikken dat Amazon registreert op aankomsten met de affiliatietag, ongeacht herkomst (Google, Bing, direct, social, e-mail, crawlers, herhaalbezoek).
- **143** is het aantal klikken dat Google Search Console aan de property toekent (4.002 vertoningen, CTR 3,57%, positie 7,82). De 318 zichtbare zoekopdrachten daarbinnen zijn samen 1.090 vertoningen en 14 klikken (CTR 1,28%, positie 10,57).

Gemeten reconciliatie (`reports/phase105_commercial_monitor.json`): de twee tellingen staan **naast elkaar** en er wordt géén aandeel aan elkaar toegekend (`CROSS_SYSTEM_NOT_ATTRIBUTABLE`). Een percentage "Google-organisch van de Amazon-klikken" is niet te bewijzen: het zijn verschillende meetsystemen over verschillende perioden. Het niet-Google-deel blijft `NOT_OBSERVABLE` en wordt niet als "bots" of "testverkeer" bestempeld.

Wat in deze fase feitelijk is gecontroleerd:

| Controle | Uitkomst |
| --- | --- |
| Automatische linkvalidatie | `AmazonLinkValidator` is een pure functie (URL-, host-, tag- en ASIN-controle) zonder netwerkoproep; validatie veroorzaakt dus geen marketplaceklik. |
| Health-monitoring | `checkAmazonHealth` doet alleen een HTTP-controle wanneer een `inspect`-functie wordt meegegeven. `scripts/check_amazon_health.mjs` geeft die niet mee: de healthcheck is statisch en raakt Amazon niet. |
| Productietests (Node) | Geen enkele productietest haalt een Amazon- of eBay-product-URL op; de affiliate-URL's komen alleen als string/fixture voor. De enige echte marketplace-aanroepen in scripts zijn eBay-API-token/quotumaanroepen in Phase 102, niet via een affiliate-link. |
| Browser-E2E | `tests/e2e/e2e-gates.js` blokkeert (`route.abort()`) alle Amazon- en eBay-hosts en voorkomt in een capture-listener de standaardnavigatie op affiliate-links. Een E2E-run kan dus geen echte marketplaceklik veroorzaken. |
| Bots en crawlers | Server-side botfilter (`AnalyticsTracker`) blijft actief; nieuw is dat WebDriver-, automation- en verborgen-paginaverkeer als testmeting wordt opgeslagen en nooit als commerciële klik. |
| Prefetching en prerendering | In de SSR-templates en `server.js` zijn geen `rel="prefetch"`, `speculationrules`- of `prerender`-instructies gevonden (gerichte grep, 0 treffers). Prefetch van affiliate-links is daarmee niet aanwezig in de eigen code. |
| Dubbele klikregistraties | Client-debounce van 1.200 ms per element blijft actief; daarnaast blijft de server-rate-limit op `/api/affiliate/track` staan. |
| Redirectgedrag | `/api/affiliate/out` geeft HTTP 410; er is geen automatische redirect en geen server-side doorklik die zelf een marketplaceverzoek doet. |
| Eigen testverkeer | Nieuwe scheiding: WebDriver-vlag, automation-user-agent (Playwright, HeadlessChrome, Lighthouse, Selenium) en verborgen pagina's worden in de client én op de server als test gemarkeerd (`automation_reason`), ongeacht `NODE_ENV`. |

Belangrijk: dit toont aan dat de **eigen** controles geen marketplaceklikken kunnen activeren. Het verklaart niet hoe Amazon tot 1.913 klikken komt; daarvoor ontbreken de marketplace-logboeken en een analytics-export. Die verklaring wordt niet geconstrueerd.

## 4. Affiliate-conversiemeting

Hergebruikt: `AnalyticsTracker` (SQLite `analytics_events`, whitelisted metadata), `/api/affiliate/track`, de bestaande consent- en origin-controle en de bestaande debounce. Niets daarvan is versoepeld.

Per uitgaande klik wordt — waar beschikbaar — vastgelegd:

| Dimensie | Veld | Status |
| --- | --- | --- |
| Marketplace | `marketplace` (amazon.nl/.de, ebay.nl/.de) | gemeten |
| Machinemodel | `model`, `model_slug` | gemeten (modelcontext van de pagina) |
| Modelvariant | `query_variant` (buttonvariant A/B) | gemeten als **buttonvariant**, niet als machine-uitvoering |
| OEM-onderdeelnummer | `part_number` (genormaliseerd) | gemeten |
| ASIN | `asin_if_known` | gemeten voor Amazon |
| eBay-itemreferentie | `offer_reference` (nieuw, uit `/itm/<id>/`) | gemeten voor eBay |
| Origineel/aftermarket | `condition` (nieuw: `ORIGINAL` / `AFTERMARKET` / `UNKNOWN`) | gemeten op de onderdeelpagina; op de modellentabel niet als apart veld |
| Bronpagina | `page_path` / `source_page` | gemeten |
| Positie koopknop | `offer_position` | gemeten (1–50, anders null) |
| Apparaattype | `device_type` / `is_mobile` | gemeten |

Privacy: geen persoonsgegevens, geen ruwe IP-adressen, geen individuele serienummers. De server bewaart alleen whitelisted sleutels; `ip`, `email` en vergelijkbare velden zijn niet whitelisted (door de testSuite gecontroleerd). Er is één event per klik: de debounce plus `event_id` voorkomen dubbele registratie.

De drie niveaus blijven gescheiden:

1. **Uitgaande klik** — eigen eerste-partijmeting, alleen met consent en alleen van een zichtbare, niet-geautomatiseerde browser.
2. **Geregistreerde marketplaceklik** — uitsluitend uit de officiële Associates-rapportage (1.913 in de baseline).
3. **Verkochte eenheid** — uitsluitend uit dezelfde rapportage (2 besteld, 2 verzonden). De eigen klikmeting leidt nooit een verkoop af.

## 5. Conversie-optimalisatie koopervaring

Gemeten op de publieke productie-HTML (`reports/phase105_buyer_experience.json`), zonder één marketplace-URL aan te roepen:

| Pagina | Status | Koopknoppen | Directe groepen | Zoekgroepen | Rijen | Amazon `/dp/` | eBay `/itm/` |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `/kettingzagen/ms-210/onderdelen/` | 200 (1,28 MB) | 780 | 207 | 242 | 237 | 201 | 188 |
| `/onderdeelnummer/00004007000/` | 200 | 30 | (eigen kaartopbouw) | — | — | 2 | 28 |
| `/onderdelen/?q=bougie` | 200 | 188 | 20 | 100 | 30 | 16 | 24 |

Verder gemeten: 0 tagverwisselingen tussen NL (`srihldecoder2-21`) en DE (`srihldecode00-21`), 0 keer `Gegarandeerd passend`, 60 keer `Bevestigde compatibiliteit` op de zoekpagina, viewport-metatag aanwezig op alle drie pagina's, 20 responsieve klassen op de modelonderdelenpagina en 117 op de onderdeelpagina.

Doorgevoerde verbetering: een rij in de modellentabel zonder énige gecontroleerde aanbieding is geen leeg vak meer maar krijgt een expliciete verwijzing naar de onderdeelpagina ("Bekijk onderdeel"), zonder beschikbaarheidsclaim. Bestaande directe ACTIVE-aanbiedingen, hun volgorde en de zoekfallbacks zijn niet gewijzigd; zoekfallbacks blijven gescheiden en ingeklapt zodra er een directe aanbieding is.

Visueel gecontroleerd in Phase 106 met een echte browser op productie (desktop 1440×900 en mobiel 390×844; screenshots in `reports/phase106_buyer_experience/`). Resultaat: geen horizontale overflow en viewport-metatag aanwezig op alle zes pagina's; van de 3.624 gemeten kooplinks waren er 1.363 direct (`/dp/`, `/itm/`) en **0** daarvan pas na uitklappen zichtbaar — elke directe aanbieding is met één klik bereikbaar. Wel gevonden: `/kettingzagen/ms-201/onderdelen/` geeft **404** en de variantpagina `/kettingzagen/ms-201-t/onderdelen/` toont 0 onderdelen, waardoor prioriteitsmodel MS 201 (12.760) op de site geen kooproute heeft. Dat is vastgelegd, niet stilzwijgend "opgelost": een extra publieke pagina zou de 843-onderdelen-invariant wijzigen.

## 6. Affiliate-activatie (activation-first)

Opnieuw gemeten met dezelfde runtime-poort als de site in een eigen snapshot (`reports/phase105_affiliate_coverage.json`, gegenereerd met `node scripts/phase104c_affiliate_coverage.mjs --out=reports/phase105_affiliate_coverage.json --phase=105` op 3 december 2026 ná het samenvoegen van main-PR #214 in deze branch). Het snapshot draagt nu zijn eigen faselabel `105`; het 104C-snapshot blijft ongewijzigd op zijn historische meting (3.207 / 3.353 / 67,2%), zodat de 104C-contracttest op zijn eigen cijfers blijft draaien:

| Meting | Waarde |
| --- | --- |
| Canonieke onderdelen | 18.480 |
| Amazon actief | 3.279 (NL 1.511 / DE 1.768) |
| eBay actief | 7.894 (NL 5.619 / DE 2.275) |
| Unieke onderdelen met ≥1 koopoptie | 3.395 (18,37% van de catalogus) |
| Dekking prioriteitsmodellen | 67,7% van 5.579 |
| Nieuwe ACTIVE-aanbiedingen deze fase | **0** |
| Nieuwe unieke koopbare onderdelen | **0** |
| Automatisch aangevulde bewijsrecords | **0** |

`reports/phase105_activation_priority.json` rangschikt de werkvoorraad op gemeten gat × gemeten GSC-vraag. De bovenste tien:

| # | Model | Onderdelen zonder koopoptie | Dekking | GSC-vertoningen | Score |
| --- | --- | --- | --- | --- | --- |
| 1 | MS 201 | 220 | 27,4% | 58 | 12.760 |
| 2 | MS 200 | 134 | 48,5% | 75 | 10.050 |
| 3 | MS 261 | 192 | 46,4% | 52 | 9.984 |
| 4 | BR 600 | 94 | 60,7% | 89 | 8.366 |
| 5 | MS 210 | 46 | 83,3% | 126 | 5.796 |
| 6 | MS 362 | 119 | 69,4% | 47 | 5.593 |
| 7 | MS 880 | 156 | 43,5% | 35 | 5.460 |
| 8 | MS 440 | 40 | 85,6% | 110 | 4.400 |
| 9 | BR 500 | 108 | 55,4% | 31 | 3.348 |
| 10 | BG 86 | 38 | 77,5% | 58 | 2.204 |

De werkvoorraad bevat 50 concrete onderdeelnummers zonder eerste koopmogelijkheid. Er is niets geactiveerd: zonder geautoriseerde marketplace-toegang kan geen enkele kandidaat de bestaande poorten doorlopen. Two-Gate, per-marketplace caps, verzendbewijs voor DE, kill-switches en bewijsnormen zijn ongewijzigd; `NEEDS_EVIDENCE` blijft staan en er is niets aan `REJECTED` toegevoegd.

## 7. Amazon Creators API — gereedheid zonder toegangsclaim

Bestaande architectuur hergebruikt: `AmazonCreatorsClient` (per-seconde- en dagquotum, klokbeveiliging), `AmazonCreatorsTransport` (token-caching, marketplacegebonden partners-tag, `GetItems`/`SearchItems`/`GetVariations`/`GetBrowseNodes`, response-limiet, redirect- en auth-classificatie) en `AmazonCreatorsAdapter` (eligibility).

Gemeten op 3 december 2026 (`reports/phase105_partnership_readiness.json`):

| Onderdeel | Uitkomst |
| --- | --- |
| Preflight amazon.nl / amazon.de | `BLOCKED_NO_CREDENTIALS` |
| Ontbrekende variabelen | `AMAZON_CREATORS_CLIENT_ID`, `AMAZON_CREATORS_CLIENT_SECRET`, `AMAZON_CREATORS_PARTNER_TAG_NL`/`_DE`, `AMAZON_CREATORS_CREDENTIAL_VERSION` (3.2) |
| Netwerkoproep gedaan | Nee — alleen preflight op de vorm van de configuratie |
| Eligibility | **niet eligible**: 2 verzonden eenheden van de vereiste **10 binnen de afgelopen 30 dagen**, nog 8 nodig — plus enrollmentslot en definitieve Associates-acceptatie |
| Kunstmatige aankopen of gestimuleerde klikken | Nee |

De drempel in `AmazonCreatorsAdapter.js` is in Phase 106 gecorrigeerd: die stond op 3 kwalificerende verkopen binnen 180 dagen en volgt nu de actuele officiële documentatie (10 kwalificerende verkopen in de afgelopen 30 dagen, plus definitieve Associates-acceptatie en API-registratie per marketplace; bron https://affiliate-program.amazon.com/creatorsapi/docs/). De integratie is voorbereid en faalt gesloten; er is geen API-toegang geclaimd. Zodra de vier variabelen als secret beschikbaar zijn en de accountdrempel is gehaald, kan de bestaande client zonder codewijziging worden aangezet.

## 8. eBay-toegang

| Onderdeel | Uitkomst |
| --- | --- |
| Clientstatus | `NOT_ENABLED` (`EBAY_ENABLED` niet op `true`) |
| Ontbrekende variabelen | `EBAY_CLIENT_ID`, `EBAY_CLIENT_SECRET`, `EBAY_EPN_CAMPAIGN_ID` |
| Verzoeken naar eBay | **0** — de preflight is lokaal en er is geen tokenpoging gedaan |
| Foutclassificatie | Nieuw: 401 → ongeldige credentials, 403 → toegang geweigerd, 429 → quotum, 5xx → transportfout; alleen een gemeten status leidt tot een status |
| Activatiebatch | Niet uitgevoerd; geen toegang, dus geen batch en geen versoepeling |

De eerdere HTTP 403 uit Phase 104C is niet opnieuw opgetreden, omdat er in deze omgeving geen geactiveerde client is: er is niets verstuurd. Dat is een eerlijke `NOT_ENABLED`, geen "opgelost".

## 9. GSC-synchronisatie

De bestaande Phase 104C-pijplijn is opnieuw uitgevoerd (3 december 2026):

| Onderdeel | Uitkomst |
| --- | --- |
| Status | `BLOCKED_NO_CREDENTIALS` (exit 2) |
| Nieuwste definitieve periode die de API zou leveren | t/m 30 november 2026 (de run detecteerde een nieuwere periode dan de bestaande export t/m 29 november) |
| Autorisatie | Geen van de drie varianten aanwezig; benodigd: `GSC_SERVICE_ACCOUNT_JSON`, of `GSC_CLIENT_EMAIL` + `GSC_PRIVATE_KEY`, of `GSC_CLIENT_ID` + `GSC_CLIENT_SECRET` + `GSC_REFRESH_TOKEN` |
| Scope | `https://www.googleapis.com/auth/webmasters.readonly` (uitsluitend lezen) |
| Snapshotduurzaamheid | Bestaande gedateerde snapshots en exportbestanden blijven staan; een bestaand exportbestand voor dezelfde periode wordt niet overschreven |
| Meting | Geen nieuwe data opgehaald; er is dus geen synchronisatie geclaimd |

In rapportages blijven de property-totalen (4.002 vertoningen, 143 klikken, CTR 3,57%, positie 7,82) en de zichtbare zoekopdrachten (1.090 vertoningen, 14 klikken, CTR 1,28%, positie 10,57) gescheiden; ze worden niet als dezelfde dataset vergeleken.

## 10. Commercieel monitoringsrapport

Nieuw: `scripts/phase105_commercial_monitor.mjs` → `reports/phase105_commercial_monitor.json`, met per marketplace:

- geregistreerde marketplaceklikken, bestelde en verzonden artikelen, conversie, commissie en commissie per klik (officiële rapportage of de vastgelegde baseline, nooit geschat);
- eigen uitgaande klikken per marketplace, plaatsing en apparaattype, met test- en automatiseringsverkeer uitgesloten;
- verkeersreconciliatie met expliciete `NOT_OBSERVABLE`-categorieën;
- dekking per model en unieke koopbare onderdelen;
- de activation-first werkvoorraad en de modellen met de grootste commerciële kans.

Financiële bedrijfsgegevens staan uitsluitend in deze interne rapporten; geen enkele publieke pagina bevat omzet-, conversie- of commissiecijfers.

## 11. Validatie

| Check | Uitslag |
| --- | --- |
| `node scripts/check_affiliate_consistency.mjs` | exit 0 (3.516 records, 0 overtredingen) |
| `node tests/affiliate_quality_gate.test.js` | exit 0 (7/7 gates) |
| `node scripts/audit_public_trust_claims.mjs` | exit 0 |
| `node tests/phase105_affiliate_revenue.test.js` (nieuw) | 105 asserties geslaagd (inclusief de correctie dat er géén verkeersaandeel wordt geclaimd) |
| `node tests/phase68_affiliate_conversion.test.js` | 20/20 geslaagd (clientgedrag ongewijzigd) |
| `node tests/phase683_tracking_integrity.test.js` | 3/3 geslaagd, 3× herhaald |
| `node tests/phase60_commercial_growth.test.js` | geslaagd |
| Volledige suite | zie CI `node-contract-tests` op de PR-head; lokaal zijn de gerichte suites hierboven gedraaid |

De eerste CI-run op deze PR zakte alleen op `phase683_tracking_integrity.test.js` (2 rijen in plaats van 3): die suite vergeleek de globale rijtelling van alle affiliate-events, terwijl een eerdere suite (`phase54a`) al één rij in dezelfde gedeelde analysetabel achterlaat en de SQLite-writes asynchroon zijn. De controle is daarom gescoped op de `event_id`s van deze request, met een korte begrensde wachttijd en een expliciete denied-consent-controle op dezelfde IDs; er is geen bewijsnorm verlaagd.

De nieuwe suite dekt: de click-integriteitsclassificatie (mens, WebDriver, automation-UA, crawler, verborgen pagina, geen consent, dubbele klik), uitsluiting van test-/automatiseringsrijen, het lezen van een Associates-export (komma/punt, duizendtallen, ontbrekende kolommen, onbekende tags), de conversie- en commissieberekening uit de gemeten baseline, de verkeersreconciliatie (twee tellingen naast elkaar, géén aandeel), de activation-first rangorde zonder activatie, de eBay/Creators-classificatie en de whitelist-/templatewaarborgen.

## 12. Resterende blockers

1. **Geen officiële Associates-export in deze omgeving.** De vastgelegde baseline (1.913 / 2 / 2 / €3,54) is de laatst gemeten stand, overgenomen uit het Amazon Associates-dashboard (handmatige export/screenshot; er is geen CSV-export beschikbaar). Nieuwe maandcijfers vereisen een nieuwe export via `--associates=<csv>`.
2. **Geen marketplace-toegang.** eBay is niet geconfigureerd (0 verzoeken gedaan), Amazon Creators mist vier variabelen en de accountdrempel is met 2 verzonden eenheden (van 10 in 30 dagen) nog niet gehaald. Nieuwe activaties blijven daardoor 0 en verzonden artikelen worden nergens als bevestigde kwalificerende verkopen gerapporteerd.
3. **Geen GSC-autorisatie.** De pijplijn is klaar en detecteert de nieuwe periode, maar zonder leesrechten wordt er niets opgehaald (`BLOCKED_NO_CREDENTIALS`).
4. **Geen analytics-export uit productie.** De eigen uitgaande klikmeting is lokaal (`LOCAL_ENVIRONMENT`); zonder productie-export is het aandeel niet-Google-verkeer niet te splitsen.
5. **Geen productietoegang tot Render en geen analytics-export.** De Render-integratie geeft `Unauthorized` en de productie-omgeving is vanuit deze werkruimte niet uit te lezen; daardoor zijn bestaande eBay-batchrunners en productieklikcijfers niet te controleren. Benodigd: Render-integratie opnieuw autoriseren (of de aanwezigheid van `EBAY_CLIENT_ID`, `EBAY_CLIENT_SECRET`, `EBAY_EPN_CAMPAIGN_ID` op de service bevestigen) en een geautoriseerde analytics-export.
6. **Prioriteitsmodel MS 201 heeft geen kooproute op de site.** `/kettingzagen/ms-201/onderdelen/` is 404 en de variantpagina toont 0 onderdelen; het publiceren van een extra pagina zou de 843-invariant wijzigen en is daarom niet zonder opdracht gedaan.
6. **Amazon DE en eBay-inkomsten** blijven `NOT_MEASURED` totdat hun rapportages beschikbaar zijn.
