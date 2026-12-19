# Affiliate Click Recovery & Conversion Optimization — Eindrapport

**Repository:** `gel2701/stihl-decoder`  
**Productie:** `https://www.stihldecoder.nl`  
**Analysebasis:** 14 oktober t/m 18 december 2026  
**Datum oplevering:** 19 december 2026  
**Code-release:** PR #447, head `97a6bb5476101caa9123bd4e9a32b9172cd3e58b`, squash `aced3a04c9a62469b19e94ded69e1f5ed16807e2`  
**Productiecommit:** `2c6bc1cbcfdd3de98cf029db050302d1d34d4b35` (bevat squash `aced3a04`; `/api/version` bevestigd op 19 december 2026 om 01:20Z)  
**Productie-audit:** `output/affiliate_click_recovery/after.json`, gegenereerd 19 december 2026 om 01:20:30Z, `affiliate_links_opened: false`  
**Nulmeting:** `output/affiliate_click_recovery/baseline_before.json` (productiecommit `a61fa914da11fc1dc0c0fcdbed812d52759e7560`)
**Latere productiecontrole:** 19 december 2026 om 23:29Z op `/api/version` commit `784d10764bb3037d508f40279e430d8e286e2fc2`; audit `affiliate_links_opened: false`, 38 van de 39 geauditeerde URL's HTTP 200 en 1 URL HTTP 404 (zie E.2).

---

## A. Omslagpunt

### A.1 Bewezen feit: de scherpe GA-daling op 13 november is het einde van lokaal testverkeer

De GA4-cijfers voor 8–16 november 2026 (property `551280812`) laten zien dat de totale sessies op 12→13 november instorten van 42 naar 3, maar dat dit volledig door het wegvallen van localhost-sessies komt. De productiewebsite zelf blijft in die periode stabiel op 3–9 sessies per dag.

| Datum (2026) | Sessies totaal | Waarvan localhost | Waarvan productie `www` | Organisch productie | GA `affiliate_click` |
|---|---:|---:|---:|---:|---:|
| 8 nov | 52 | 43 | 9 | 9 | 0 |
| 9 nov | 88 | 84 | 4 | 3 | 0 |
| 10 nov | 110 | 105 | 5 | 4 | 0 |
| 11 nov | 124 | 117 | 7 | 5 | 0 |
| 12 nov | 42 | 39 | 3 | 1 | 0 |
| 13 nov | 3 | 0 | 3 | 1 | 0 |
| 14 nov | 4 | 0 | 4 | 1 | 0 |
| 15 nov | 4 | 0 | 4 | 1 | 0 |
| 16 nov | 3 | 0 | 3 | 2 | 0 |

- Van 8 t/m 12 november waren 393 van de 416 sessies direct verkeer; 388 van die 416 kwamen van localhost, vrijwel allemaal Direct en met 0 engagement. Vanaf 13 november zijn er 0 localhost-sessies.
- De eerste structurele productiedag is daarmee **13 november 2026**: de totale GA-instorting is een meet- en testverkeer-effect, geen instorting van echte websitebezoekers.
- In 8–16 november staat **0** GA `affiliate_click`-events. De eerste geregistreerde GA `affiliate_click`-events in de latere periode zijn 4 op 8 december, 16 op 13 december, 23 op 15 december, 2 op 16 december en 3 op 17 december.

### A.2 Wat niet bewezen kan worden

- Er zijn geen officiële dagelijkse Amazon PartnerNet- of eBay EPN-klikreeksen voor 8–16 november beschikbaar. De invloed van het einde van lokaal testverkeer op de **officiële** marketplaceklikken op 13 november is daarom niet rechtstreeks te bewijzen.
- De beschikbare eerste-partij-klikdata (`output/phase120/affiliate_overview.json`, t/m 16 december) is geaggregeerd en bevat geen volledige dagreeks per marketplace. Een exacte officiële klikdatum van omslag kan daaruit niet worden afgeleid.
- De GA-daling is geen bewijs dat historische klikken bots waren. De GA-data bewijzen alleen dat het **GA-sessievolume** rond 8–12 november door localhost-testverkeer werd opgeblazen. Voor de officiële klikken op 17 december geldt een aparte meting (zie D).

**Betrouwbaarheid:** hoog voor de verklaring van de GA-sessiedaling (host-dimensie en engagement zijn direct gemeten); beperkt voor de officiële marketplaceklikken in 8–16 november (geen dagelijkse PartnerNet/EPN-data). Feiten en vermoedens zijn hierboven gescheiden.

---

## B. Technische problemen

Alle wijzigingen zijn binnen de bestaande affiliate-infrastructuur gedaan. Two-Gate, `ACTIVE`-voorwaarden, consentregels, origin-guards, kill-switches en scrapingverboden zijn niet versoepeld of uitgebreid.

| Bestand / component | Geconstateerde fout | Effect op affiliateklikken | Uitgevoerde correctie |
|---|---|---|---|
| `src/components/PartDetailPageTemplate.js` | Op onderdeelpagina's met een directe aanbieding bleef de zoekfallback van dezelfde marketplace zichtbaar. Ook stonden alle zoekfallbacks van andere marketplaces open tussen de koopknoppen en de rest van de pagina. | De bezoeker kreeg meerdere zoekknoppen te zien naast of vóór de geverifieerde directe koopknop; de directe kooproute was minder eenduidig. | Zoekfallbacks voor een marketplace met een directe aanbieding worden verborgen. Relevante fallbacks van andere marketplaces staan in een standaard ingeklapte `<details data-search-options="collapsed">` met `Meer zoekopties (+N)`. De directe koopknop staat vooraan. |
| `src/components/MarketplaceButtons.js` | Bij een geverifieerde directe aanbieding werden extra zoekfallbacks van andere providers als gewone knoppen naast de directe knop getoond. | Zoekfallbacks concurreerden met directe koopknoppen op model- en discoverykaarten. | `secondaryHtml` plaatst extra zoekfallbacks in een ingeklapte `<details>`-groep zodra er een directe aanbieding is; NL-samenvatting `Meer zoekopties (+N)`, DE-samenvatting `Weitere Suchoptionen (+N)`. Alleen-zoekresultaten blijven direct zichtbaar. |
| `src/parts/MaintenancePartPriority.js` (nieuw), `src/components/ModelPageTemplate.js`, `src/components/de/GermanPages.js` | De kooproute op modelpagina's vulde de eerste zes slots met generieke of minder relevante onderdelen; onderhoudssets, bougies, filters, carburateurs en startonderdelen kwamen daardoor minder vaak bovenaan. | Minder relevante directe koopknoppen bovenaan veelbezochte modelpagina's; bezoeker moest verder zoeken naar onderhoudsonderdelen. | Bestaande model-onderdeelrelaties worden onderhoudsgericht geordend: kits (prioriteit 3), bougie/filter/carburateur/starter/startkoord (2), overig (0). Ongeldige of dubbele onderdelen worden verwijderd, de oorspronkelijke volgorde blijft bij gelijke prioriteit behouden, maximaal 6 koopbare onderdelen en maximaal 60 aanbieding-lookups per pagina. Alleen bestaande relaties en bestaande directe aanbiedingen worden gebruikt; geen nieuwe compatibiliteit verzonnen. |
| `src/components/SiteAnalytics.js`, `src/components/PartsDiscoveryPageTemplate.js`, `src/components/ModelPartsPageTemplate.js` | Automatisch browser- en testverkeer kon dezelfde GA `affiliate_click`-events en eerste-partijpayload versturen als een menselijke bezoeker. | Vervuiling van GA en interne klikcijfers door tests, WebDriver, headless browsers en verborgen pagina's. | Detectie van `WEBDRIVER_FLAG`, `AUTOMATION_USER_AGENT` en `HIDDEN_PAGE`; automatische klikken krijgen `is_test: 1`, `visibility_state` en `automation_reason`. De GA `affiliate_click` wordt alleen verstuurd als `!isTest` en niet in testmodus. Eerste-partij-beacons blijven voor diagnose bestaan; consentregels zijn niet veranderd. |
| `src/analytics/AffiliateClickIntegrity.js` | Een directe klik kon zowel als `affiliate_click` als als `_spec`-companionevent (bijv. `amazon_verified_product_click`) in dezelfde telling voorkomen. | Dubbeltelling in de eerste-partij-klikregistratie en onzuivere direct/zoek-verhouding. | `summarizeOutboundClicks` dedupliceert de `_spec`-companion bij een bestaande basis-`affiliate_click` en sluit test-/automatiseringsrijen apart uit. Nieuwe uitsplitsingen: `by_link_type`, `by_provider_and_link_type`, `by_market`, `by_model`, `by_page_type` en `excluded.test_flag`/`excluded.automation_marker`. |
| `tests/phase118_amazon_buy_options.test.js`, `tests/phase56b_amazon_exact_match_pilot.test.js`, `tests/e2e/passport-and-stopheling.spec.js` | Bestaande tests verwachtten nog de oude zichtbare zoekfallback of een GA-event vanuit een als automation herkende Playwright-browser; de nieuwe regressietest bevatte `/dp/`-fixtures zonder allowlistvermelding. | CI-rood op shard 6 en browser-e2e; geen productie-effect. | Verwachting voor beide directe Amazon-markten aangepast aan de gewenste schone kooproute; nieuwe test aan de bestaande `/dp/`-allowlists toegevoegd. De consent-e2e test simuleert voor de menselijke consent-tak bewust niet-automatiseringssignalen; de nieuwe unit-test bewijst dat echte automatisering juist wordt onderdrukt. |
| `scripts/affiliate_click_recovery_audit.mjs` (nieuw), `tests/affiliate_click_recovery.test.js` (nieuw, 7 tests) | Geen bestaande publieke, meetbare vóór/na-audit zonder affiliatelinks te openen. | Geen direct klikaantal-effect; wel nodig om wijzigingen veilig en herhaalbaar te verifiëren. | Publieke HTML-audit van 39 pagina's plus coverage-snapshot; opent nooit Amazon- of eBay-bestemmingen (`affiliate_links_opened: false`). Gerichte regressietests dekken inklappen, onderdeelroutes, automatiseringsdetectie, dedupe en onderhoudsprioriteit. |

---

## C. Commerciële verbeteringen

### C.1 Herstelde kooproutes

- **11 onderdeelpagina's** met een bestaande directe aanbieding (6 NL, 5 DE) hebben nu een directe koopknop zonder concurrerende zichtbare zoekfallback.
- Op **6 NL-onderdeelpagina's** zijn **8 zoekfallbacklinks voor dezelfde marketplace** verwijderd: `00004007000`, `11104007005`, `11231201612`, `11231201613`, `00006421223`, `42821200611`.
- Op **8 onderdeelpagina's** (4 NL, 4 DE) zijn de resterende zoekfallbacks van andere marketplaces ingeklapt: **8 links** in totaal.
- Op **3 discovery-zoekpagina's** (`bougie`, `luchtfilter`, `kettingwiel`) zijn **102 zoekfallbacklinks** ingeklapt; de directe kaarten blijven zichtbaar.
- Op de **10 DE-prioriteitsmodelpagina's** zijn **47 zoekfallbacklinks** ingeklapt; de directe koopknoppen blijven zichtbaar.

### C.2 Bestaande ACTIVE-aanbiedingen

Alle bestaande aanbiedingen en dekking zijn ongewijzigd behouden. De coverage-snapshot vóór en na is identiek (alleen de timestamp verschilt):

| Dekkingsmaat | Vóór | Na |
|---|---:|---:|
| Unieke onderdelen met enige ACTIVE-aanbieding | 7.775 | 7.775 |
| NL-uniek | 7.631 | 7.631 |
| DE-uniek | 3.916 | 3.916 |
| Beide markten | 3.772 | 3.772 |
| Alleen NL | 3.859 | 3.859 |
| Alleen DE | 144 | 144 |
| Amazon ACTIVE-onderdelen | 2.180 | 2.180 |
| Amazon registeraanbiedingen / overlay | 3.579 / 154 | 3.579 / 154 |
| eBay ACTIVE-onderdelen | 6.309 | 6.309 |
| Totaal ACTIVE-aanbiedingen | 17.527 | 17.527 |

- **0** bestaande ACTIVE-aanbiedingen zijn verwijderd of afgekeurd; **0** nieuwe aanbiedingen zijn goedgekeurd; ontbrekend bewijs blijft `NEEDS_EVIDENCE`.
- In de geauditeerde pagina's staan **749 directe affiliatelinks zichtbaar** (vóór: 748; netto +1 door de gewijzigde modelkooproutes) en **0 directe links in een ingeklapt blok**. Zoekfallbacks dalen van 273 naar 269 totaal, waarvan 157 nu ingeklapt en 112 nog zichtbaar (vooral op pagina's zonder directe aanbieding).

### C.3 Verbeterde model- en onderdeelpagina's

- **20 van de 20** prioriteitsmodelpagina's (10 NL + 10 DE) hebben een gewijzigde, onderhoudsgerichte kooproute; alle 60 NL- en 60 DE-koopslots blijven gevuld. Voorbeelden: MS 170 NL toont nu onderhoudsset/bougie/filter/carburateur in de eerste vier slots; MS 250 NL en DE tonen eveneens onderhoudsonderdelen bovenaan.
- **11 van de 16** geauditeerde onderdeelpagina's (met een directe aanbieding) hebben een schonere directe kooproute; 3 alleen-zoekpagina's behouden hun zichtbare fallback; 2 pagina's zonder aanbod zijn onveranderd.
- **3 van de 3** discovery-pagina's tonen directe koopkaarten zonder open concurrerende zoekfallbacks.
- In totaal zijn **34 van de 39** geauditeerde pagina's aantoonbaar verbeterd; dezelfde componenten gelden sitebreed voor alle pagina's die deze templates gebruiken.
- **NL/DE-marketplace:** dezelfde-markt-zoekfallback wordt alleen verborgen voor de marketplace die al een directe aanbieding heeft. Duitse bezoekers houden Amazon.de/eBay.de als primaire route; Nederlandse bezoekers Amazon.nl/eBay.nl. Alternatieve markten blijven bereikbaar via de ingeklapte zoekopties.
- **Mobiel:** de bestaande directe quick-buy-knoppen en `min-height: 44px`-tapdoelen blijven behouden; de ingeklapte samenvatting heeft eveneens een 44px-tapdoel. De bestaande browser-e2e-journeys (inclusief mobiele viewport) zijn groen. Er is geen cosmetische wijziging zonder functie toegevoegd.

---

## D. Meetresultaten

### D.1 Historische eerste-partij-klikregistratie (t/m 16 december 2026)

Bron: `output/phase120/affiliate_overview.json` in `after.json`/`baseline_before.json`; filter `event_type=affiliate_click`, test- en automatiseringsrijen uitgesloten.

| Meetgegeven | Waarde |
|---|---:|
| Echte eerste-partij-klikken | 2.878 |
| Totaal inclusief test | 2.880 (2 testklikken uitgesloten) |
| Amazon | 2.852 (NL 2.820; DE 32) |
| eBay | 26 (NL 22; DE 4) |
| Direct product | 82 (Amazon 62; eBay 20) |
| Zoekfallback | 2.796 (Amazon 2.790; eBay 6) |
| Pagina-type `search` | 2.843 |
| Pagina-type `part_detail` | 35 |
| Topmodellen | BR 500 146; 017 138; 044 138; 009 136; 024 128; TS 410 119; MS 231 99; 034 83; BG 56 75; BT 120 71 |
| Toponderdeelnummers | niet afzonderlijk opgenomen in de historische samenvatting; de per-onderdeel-analyse is wel beschikbaar in de ruwe events, maar niet als betrouwbare ordening in deze export |

Klikken per pagina-type en bestemming (historisch): `search` 55 Amazon direct + 14 eBay direct, 2.768 Amazon-zoek en 6 eBay-zoek; `part_detail` 7 Amazon direct + 6 eBay direct en 22 Amazon-zoek.

**Direct versus zoek:** van de 2.878 historische echte klikken ging slechts **82 (2,85%)** rechtstreeks naar een productpagina; **2.796 (97,15%)** gingen naar een zoekresultatenpagina. Dat verklaart waarom de vorige kooproute vooral zoekfallbacks registreerde en waarom het zichtbaar maken van bestaande directe aanbiedingen prioriteit kreeg.

### D.2 Paginaweergaven en getoonde aanbiedingen

- **Modelpaginaweergaven en onderdelenpaginaweergaven:** niet afzonderlijk betrouwbaar te scheiden in de beschikbare exports. De GA4-omgeving meet 17 december 35 paginaweergaven totaal; eerdere GA-sessies zijn per host en datum gecontroleerd, maar niet per paginatype als organische model-/onderdelenweergaven. Eerste-partij-paginaweergaven zijn niet als organisch gescheiden. Deze maatstaf is daarom als niet-meetbaar gerapporteerd in plaats van geschat.
- **Getoonde koopaanbiedingen (39 pagina's, publieke HTML):**

| Groep | Ankers vóór | Zichtbaar vóór (direct/zoek) | Ankers na | Zichtbaar na (direct/zoek) | Ingeklapt na (zoek) |
|---|---:|---:|---:|---:|---:|
| Model NL (10) | 232 | 232 (232/0) | 239 | 239 (239/0) | 0 |
| Model DE (10) | 347 | 347 (304/43) | 345 | 298 (298/0) | 47 |
| Onderdeel NL (8) | 38 | 38 (22/16) | 30 | 26 (22/4) | 4 |
| Onderdeel DE (8) | 14 | 14 (6/8) | 14 | 10 (6/4) | 4 |
| Discovery NL (3) | 390 | 390 (184/206) | 390 | 288 (184/104) | 102 |
| **Totaal** | **1.021** | **1.021 (748/273)** | **1.018** | **861 (749/112)** | **157** |

- **21 pagina's** hebben nu een ingeklapte zoekoptiegroep (`data-search-options="collapsed"`); vóór was dat 0.
- **Directe versus zoekfallbacks:** totaal directe ankers 748→749; totaal zoekankers 273→269; zichtbare zoekankers 273→112. Alle 157 ingeklapte ankers zijn zoeklinks; 0 directe links zijn ingeklapt.

### D.3 GA en officiële marketplacecijfers

- **GA4 17 december:** 18 sessies (17 Organic Search + 1 Direct), 35 paginaweergaven, **3** `affiliate_click`-events op `/de/bladblazers/sha-56/ersatzteile/`.
- **GA `affiliate_click` 8–16 november:** 0. **8 december:** 4. **13 december:** 16. **15 december:** 23. **16 december:** 2. **17 december:** 3.
- **Amazon-rapport 17 december (door gebruiker aangeleverd, niet live geverifieerd):** 1.622 klikken, waarvan 1.599 onder tracking-ID `srihldecoder2-21`; 2 indirecte bestellingen, 0 directe bestellingen, € 3,54 commissie.
- **eBay EPN:** geen officiële rapportcijfers beschikbaar in deze omgeving.
- **Verklaring van het grote verschil (1.622 Amazon vs. 18 GA-sessies / 3 GA-events):**
  - GA `affiliate_click` wordt alleen verstuurd door bezoekers met toestemming én JavaScript, via de eerste-partijhandler; niet-consentende bezoekers, JS-loze verzoeken, link-previews/checkers en geautomatiseerd verkeer vallen daarbuiten. Vóór de correctie konden ook tests en automation GA-events veroorzaken; dat is nu afgeschermd.
  - Amazon telt tagverzoeken op de marketplace, niet unieke menselijke bezoekers. Het officiële aantal is daarom niet één-op-één vergelijkbaar met GA-sessies of eerste-partijkliks.
  - Eerste-partij registreerde in dezelfde historische periode 2.878 echte klikken (2.880 inclusief 2 testklikken), veel meer dan GA, maar nog steeds minder dan het Amazon-tagverzoekcijfer van één dag. Dat ondersteunt dat het Amazon-cijfer een ander meetobject is (tagverzoeken in plaats van geconsenteerde bezoekerssessies); het is **geen bewijs** dat alle extra verzoeken bots zijn. Zonder Amazon-requestlogs blijft de exacte herkomst een onderbouwde verklaring, geen bewezen oorzaak.
- **Meest geschikte cijfers voor commercieel stuurgedrag:** officiële PartnerNet/EPN-klikken en -bestellingen voor commerciële uitkomst (met het voorbehoud van tagverzoeken), en de opgeschoonde eerste-partij-events voor diagnose per route, pagina, model en markt. GA blijft een consentspecifiek menselijk steekproefsignaal en is niet geschikt als volledige klikteller. De consentregels zijn niet verruimd om hogere aantallen te krijgen.

### D.4 Google-verkeer versus affiliateklikken

- **GSC-vergelijking (door gebruiker aangeleverd):** 21 oktober–17 november 126 Google-klikken versus 18 november–15 december 395 Google-klikken, **+213,5%**. Dit is een groeisignaal, geen affiliateconversiecijfer: de GSC-export bevat geen koppeling naar geconsenteerde affiliateklikken per landingpagina.
- **Prioriteiten uit Fase 119:** MS 210 13/126, MS 440 10/111, BR 600 14/89, MS 200 16/75, MS 261 19/62, BG 86 12/58, MS 201 22/58, MS 362 8/47, MS 880 10/35, BR 500 4/31, MS 461 4/27, MS 170 10/22. De onderhoudsgerichte modelroutes raken de onderzochte prioriteitsmodellen MS 170, MS 200, MS 230, MS 250, MS 261, MS 440, 044, 066, BR 500 en BR 600 direct; er zijn geen grootschalige SEO-wijzigingen zonder bewijs doorgevoerd.

### D.5 Meetketen na correctie

- Nieuwe eerste-partij-samenvatting scheidt direct/zoek per provider, markt, model en paginatype en dedupliceert de `_spec`-companion.
- Automatische klikken worden als test gemarkeerd (`is_test: 1`, `automation_reason`, `visibility_state`) en veroorzaken geen GA `affiliate_click`.
- Geen echte affiliatelinks zijn voor tests of audits geopend; de auditrequests gingen uitsluitend naar `www.stihldecoder.nl` en gebruikten een expliciete audit-user-agent.
- **Geen bewezen stijging van echte bezoekersklikken:** de wijzigingen zijn technisch en via productie-HTML gecontroleerd, maar echte klik- en conversie-effecten moeten uit toekomstig bezoekersgedrag blijken. Er zijn geen officiële PartnerNet/EPN-cijfers na de deploy beschikbaar.

---

## E. Oplevering

### E.1 Release en CI

| Onderdeel | Resultaat |
|---|---|
| Code-PR | **PR #447** — Affiliate click recovery: restore direct buy routes and clean measurement |
| Head vóór squash | `97a6bb5476101caa9123bd4e9a32b9172cd3e58b` |
| Squash-commit | `aced3a04c9a62469b19e94ded69e1f5ed16807e2` |
| CI PR-run | `50420067259` — **10/10 jobs groen** (quality-gate, 6 contractshards, node-contract-tests, trust-audit, browser-e2e) |
| CI main-run | `50420878958` — groen na squash |
| Release-log PR | #448, squash `2c6bc1cbcfdd3de98cf029db050302d1d34d4b35` |
| Productiecommit | `2c6bc1cbcfdd3de98cf029db050302d1d34d4b35` |
| Productiecontrole `/api/version` | HTTP 200, `environment: production`, `branch: main`, database connected/persistent, 19 december 2026 01:20Z |
| Gerichte lokale tests | `tests/affiliate_click_recovery.test.js` 7/7; `tests/phase56b_amazon_exact_match_pilot.test.js` 12/12; `tests/phase118_amazon_buy_options.test.js` 8/8; `npm run test:gate` 7/7; e2e-specificatie lokaal niet uitvoerbaar door ontbrekende systeemlibs, in CI groen |

### E.2 Productiecontroles na deploy

- **Audit:** 38 van de 39 geauditeerde URL's HTTP 200; 1 URL geeft HTTP 404: `/de/ersatzteil/11231401200/`. Dit onderdeelnummer staat niet in de canonieke catalogus van 18.480 onderdelen; de NL-route geeft daar een `noindex`-pagina zonder aanbod. De audit telt deze URL mee als pagina met 0 kooplinks. `production_version.commit` = `2c6bc1cb...` bij de eerste audit en `784d1076...` bij de hercontrole op 19 december 2026 om 23:29Z; `affiliate_links_opened: false`.
- **`/onderdeelnummer/00004007000/`:** HTTP 200; geen zichtbare `Zoek dit onderdeel op Amazon.nl`; `<details data-search-options="collapsed">` aanwezig met `Meer zoekopties (+1)`; Amazon.de-fallback staat binnen het ingeklapte blok.
- **`/de/kettingzagen/ms-170/`:** 4 ingeklapte zoekoptieblokken; 0 zichtbare `amazon.de/s?`-links; kooproute bevat onderhoudsonderdelen `11300074100`, `11300074101`, `11300074103`, `11300071061`, `11231957200`, `11300802110`.
- **`/onderdelen/?q=luchtfilter`:** 50 ingeklapte zoekoptieblokken; 76 directe links, 4 zichtbare zoeklinks en 50 ingeklapte zoeklinks. Over de drie discovery-zoekopdrachten samen: 184 directe links, 104 zichtbare zoeklinks en 102 ingeklapte zoeklinks (zie D.2).
- **Coverage:** identiek aan vóór (7.775 uniek; NL 7.631; DE 3.916; beide 3.772; alleen NL 3.859; alleen DE 144; Amazon 2.180; eBay 6.309; 17.527 ACTIVE-aanbiedingen; 7.775 onderdelen met enige ACTIVE-aanbieding).

### E.3 Openstaande blokkades en aandachtspunten

- **Officiële marketplace-aantallen:** geen live toegang tot Amazon PartnerNet, eBay EPN of Render-logs in deze omgeving. De Amazon-cijfers van 17 december zijn door de gebruiker aangeleverd en niet onafhankelijk te verifiëren; officiële dagreeksen voor 8–16 november ontbreken.
- **Render-auto-deploy:** de eerste main-push na squash-merge `aced3a04` startte niet binnen circa 20 minuten; de tweede main-push via release-log PR #448 (`2c6bc1cb`) triggerde de deploy wel. Tijdens de rollout was kort een 502 zichtbaar; daarna was `/api/version` herhaaldelijk HTTP 200 op de nieuwe commit. De Render-API gaf in deze omgeving HTTP 401, dus deploylogs konden niet worden uitgelezen. Monitor de eerstvolgende auto-deploy.
- **Toekomstige resultaten:** echte kliktoename, direct/zoek-verschuiving en conversie moeten uit productiebezoekers na 19 december 2026 blijken. Alleen technische tests en HTML-controles zijn uitgevoerd; er is geen bewezen stijging geclaimd.
- **Meetbeperkingen die blijven:** GA mist niet-consentende bezoekers en is niet volledig; GSC bevat geen affiliatekoppeling; model- en onderdeelpaginaweergaven zijn niet afzonderlijk uit de beschikbare exports te scheiden. Deze beperkingen zijn niet omzeild en de consentregels zijn niet veranderd.
- **Bestaande Fase 126-bestanden** zijn niet gewijzigd; de nieuwe rapportage en audit staan in `AFFILIATE_CLICK_RECOVERY_REPORT.md` en `output/affiliate_click_recovery/after.json`.
