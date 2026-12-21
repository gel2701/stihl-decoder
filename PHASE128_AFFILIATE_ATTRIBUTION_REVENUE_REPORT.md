# Fase 128 — Affiliate Attribution & Revenue Recovery

**Repository:** `gel2701/stihl-decoder`  
**Productie:** `https://www.stihldecoder.nl`  
**Datum:** 20 december 2026  
**Eindcommit productie:** `ddf9369ba08111917be510d417f23b979e62a056` (PR #452 + follow-up PR #455)  
**Status:** code- en datawijzigingen gemerged en gedeployed; dit rapport en de registratie in docs volgen in een aparte docs-PR.

**Leeswijzer bij de cijfers.** Dit rapport scheidt vier bronnen die niet door elkaar gerekend mogen worden: (1) officiële marketplace-rapportage (Amazon PartnerNet, eBay EPN), (2) eerste-partij telemetrie (`analytics_events`), (3) GA4/GSC, en (4) productie-HTML/API-controles. Ontbrekende officiële cijfers staan als `NOT_MEASURED`/`NEEDS_EVIDENCE`; er is geen omzet-, conversie- of klikstijging geclaimd zonder officiële cijfers. De read-only audit opent nooit affiliate-bestemmingen (`affiliate_links_opened: false`).

## A. Amazon-klikafwijking van 17 december

### A.1 Waargenomen cijfers en vergelijking

| Bron | Periode | Klikken | Bestellingen | Commissie | Afgeleide verhouding |
|---|---|---:|---:|---:|---|
| Amazon-rapportage (door gebruiker aangeleverd, 17 dec) | **Periode niet opgegeven** | 1.622 totaal; 1.599 NL-tag | 0 direct, 2 indirect | € 3,54 | 0,123% per totaalklik; 0,125% per NL-tagklik; € 0,22 per 100 klikken (€ 0,0022/klik); € 1,77 per bestelling |
| Amazon-rapportage (`reports/phase106_operational_status.json`) | 2 nov–1 dec 2026 | 1.913 | 2 besteld/verzonden | € 3,54 | 0,105% (~0,1%); € 0,19 per 100 klikken (€ 0,0019/klik); € 1,77 per bestelling |
| GA4 (17 dec) | 17 dec | n.v.t. | n.v.t. | n.v.t. | 18 sessies, 35 paginaweergaven, 3 events; gebonden aan `/de/bladblazers/sha-56/ersatzteile/` |
| Eerste-partij, vóór fix (`output/phase120/affiliate_overview.json`) | t/m 16 dec | 2.878 (2.852 Amazon, 26 eBay) | geen verkoopdata | geen | 82 direct / 2.796 zoek; bevat localhost-/testperiode tot 13 nov |
| Eerste-partij, volledige read (`output/phase128/attribution_audit_after.json`) | t/m 20 dec 02:22Z | 2.887 (2.857 Amazon, 30 eBay) | geen verkoopdata | geen | 91 direct / 2.796 zoek; 2 testklikken uitgesloten |

**Belangrijkste overeenkomsten.** Het 17-decemberoverzicht heeft exact dezelfde 2 bestellingen en exact dezelfde € 3,54 als de bekende rapportage over 2 november–1 december. Ook de verhoudingen liggen vrijwel gelijk: 2/1.622 = 0,123% tegen 2/1.913 = 0,105%; het aandeel NL-tagklikken is 1.599/1.622 = 98,6%. Dat maakt het **waarschijnlijk** dat het 17-decemberoverzicht een rapportageperiode (of herhaalde cumulatieve stand) is die dezelfde bestellingen bevat, en geen opgetelde resultaten van alleen 17 december. Dit is **niet bewezen**: de rapportageperiode, tijdzone en exportspecificatie ontbreken.

**Wat de GA4-cijfers wel en niet zeggen.** GA4 telt 18 sessies, 35 paginaweergaven en 3 events op één Duitse onderdeelpagina. GA4 meet site-sessies en eigen events; het is geen meting van aankopen bij Amazon en mist bovendien sessies door consentkeuze, adblockers of externe plaatsing. Amazon telt klikken op affiliate-links met de account-tag, niet unieke bezoekers. Een verschil tussen 1.622 Amazon-klikken en 18 GA4-sessies bewijst dus niet dat er 1.604 “onverklaarbare” menselijke bezoekers waren; evenmin bewijst het dat alle klikken echt menselijk waren.

### A.2 Bewezen, onbewezen en ontbrekend bewijs

**Bewezen binnen de beschikbare bronnen:**

- De productie-HTML bevatte vóór de fix 485 Amazon-ankers, alle 485 met de juiste tag (NL `srihldecoder2-21`, DE `srihldecode00-21`), 0 verkeerde/ontbrekende tags en 0 dubbele tags (`output/phase128/attribution_audit_before.json`).
- Binnen de bestaande affiliate-infrastructuur zijn geen automatische prefetch, auto-open of dubbele redirect gevonden; links zijn gewone publieke `<a href>`-links. De HTML-audit bevestigt dit voor de 41 gecontroleerde pagina's.
- Alle affiliate-URL's staan publiek in de HTML en zijn dus herbruikbaar: wie een link kopieert en elders plaatst, klikt nog steeds onder dezelfde account-tag. Tot deze fase ontbrak een sub-ID (`ascsubtag`) om te onderscheiden vanaf welke pagina of plaatsing een klik kwam.
- De eerste-partijklikken zijn een **diagnosebron**, geen officiële verkoop- of unieke-mensentelling. De historische 2.878 klikken vallen deels samen met de localhost-testperiode tot 13 november en mogen niet als onafhankelijk geverifieerde menselijke klikken worden gepresenteerd.
- De volledige telemetrie bevat nu 496.328 rijen; daarvan zijn 2.887 als echte affiliateklikken geclassificeerd (91 direct, 2.796 zoek) en zijn 2 testklikken en 7 test-/botgebeurtenissen uitgesloten. De 2.887 is géén stijging: de oude telling van 35 kwam uit een afgekapte lezing van alleen de nieuwste 100.000 rijen.

**Onbewezen:**

- Of de 1.622 Amazon-klikken (en 1.599 NL-tagklikken) menselijke bezoekers zijn of (deels) bots, previews, scrapers, testverkeer of externe herpublicatie.
- Of de GA4-achterstand verklaard wordt door ontbrekende meting, consent, externe plaatsing of niet-menselijk verkeer.
- Of het 17-decemberoverzicht exact de periode 2 november–1 december dekt.
- Welke pagina, plaatsing of linktype de 1.599 NL-tagklikken heeft veroorzaakt; daarvoor was geen sub-ID aanwezig.

**Ontbrekend bewijs (`NEEDS_EVIDENCE`):**

- Officiële PartnerNet-export met expliciete rapportperiode, tijdzone, tag- en sub-ID-dimensie, dagreeksen 8–17 december, en besteld/verzonden/geannuleerd/geretourneerd.
- Cijfers voor de Duitse tag (`srihldecode00-21`): **NOT_MEASURED**; alleen de NL-tag is in het aangeleverde overzicht zichtbaar.
- Ruwe GA4-export voor 17 december (events, bron/medium, consentstatus) en CDN-/serverrequestlogs van de site en van de redirectketen. Render-logs waren niet toegankelijk (API 401).
- De eerste-partij-API levert geen dagreeks per 17 december, dus de 17-decemberafwijking is niet dag voor dag met eerste-partijdata te herleiden.

### A.3 Officiële rapportagedefinities en conclusie

Amazon PartnerNet definieert **klikken** als kliks op affiliate-links (niet als unieke bezoekers en niet als HTTP-requests), **bestelde artikelen** als bestelde items (niet als unieke kopers), **verzonden artikelen** als verzonden items, **omzet** als bestelde productomzet en **vergoeding** als de affiliatevergoeding. Attributie gebruikt de Amazon-sessiecookie (24 uur) en de winkelwagenperiode (90 dagen wanneer het product binnen 24 uur na de klik in de winkelwagen is gelegd). Annuleringen en retouren kunnen cijfers later verlagen; rapporten kunnen worden herzien. Daarom is een klik geen bezoeker, geen HTTP-request en geen verkoop.

**Conclusie A.** De 17-decembercijfers zijn hoogstwaarschijnlijk een periode- of cumulatief overzicht met dezelfde 2 bestellingen als 2 november–1 december, maar de periode is niet bewezen. De GA4-cijfers zijn niet één-op-één vergelijkbaar met Amazon-klikken. De nieuwe `ascsubtag` maakt toekomstige toerekening per pagina/plaatsing mogelijk; de bestaande 1.599 klikken blijven zonder officiële export en requestlogs niet herleidbaar. **Openstaand: `NEEDS_EVIDENCE`.**

## B. eBay-analyse

### B.1 Eerste-partij en officiële stand

- **Eerste-partij vóór deze fase (t/m 16 dec):** 26 klikken (22 `ebay.nl`, 4 `ebay.de`); 20 direct, 6 zoek (2,85% niet van toepassing hier: eBay-aandeel van 2.878 is 0,9%). Dit is historische diagnostiek, inclusief de vroege testperiode, geen bewezen mensenaantal.
- **Eerste-partij na volledige read (t/m 20 dec 02:22Z):** 30 klikken (22 `ebay.nl`, 8 `ebay.de`), waarvan 91 direct/2.796 zoek voor alle providers samen. De 4 extra eBay-klikken zijn na 16 december ontstaan; het aantal zoekklikken bleef gelijk. Laatste 28 dagen: 29 eBay-klikken (21 NL/8 DE); laatste 7 dagen: 16 (11 NL/5 DE); laatste 24 uur: 1 (`ebay.de`).
- **Officieel EPN:** geen officiële klik-, transactie- of commissierapportage aanwezig in de workspace. Daarom zijn officiële eBay-klikken, bestellingen, commissies en conversie **NOT_MEASURED**; er is geen eBay-omzet geclaimd.

### B.2 Campagne, marketplace en attributie

| Controle | Vóór Fase 128 | Na Fase 128 |
|---|---:|---:|
| eBay-ankers in de 41-pagina-audit | 591 | 591 |
| Juiste `campid=5339245312` | 591/591 | 591/591 |
| Juiste `mkrid` (NL `1346-53482-19255-0`, DE `707-53477-19255-0`) | 591/591 | 591/591 |
| Aantal met `customid` | 0 | 591 |
| Ongeldige/ontbrekende/dubbele `customid` | n.v.t. | 0 |
| eBay.nl direct / zoek | 233 / 82 (315) | 233 / 82 (315) |
| eBay.de direct / zoek | 249 / 27 (276) | 249 / 27 (276) |

De `campid` en `mkrid` waren dus al correct; het ontbreken van `customid` betekende dat EPN-rapportage geen onderscheid kon maken tussen pagina, marktplaats, positie en directe koopknop versus zoeklink. De nieuwe attributie voegt deterministische, niet-persoonlijke `customid`-waarden toe (maximaal 100 tekens), zonder bestaande niet-lege waarden, campagnes of marketplace-URL's te wijzigen. De twee nieuwe eBay.de-aanbiedingen zijn op productie gecontroleerd: HTTP 200 op `/de/ersatzteil/11411214730/` en `/de/ersatzteil/11456402050/`, met `campid=5339245312`, geldige `mkrid`, `customid=sd_eb_de_...` en een zichtbare eBay.de-badge.

**Conclusie B.** Aan de sitekant is eBay-attributie nu aantoonbaar aanwezig op alle 591 gecontroleerde eBay-ankers en op de nieuwe DE-pagina's. De officiële EPN-vergelijking (klikken, transacties, commissies per `customid`) is niet uitvoerbaar zonder EPN-export en blijft **`NEEDS_EVIDENCE`**.

## C. Uitgevoerde verbeteringen

### C.1 Volledige first-party telemetrie

**Oorzaak van de 35 klikken.** `getOutboundTelemetrySummary()` in `src/components/AnalyticsTracker.js` las `analytics_events` met `LIMIT 100000`. De productie-API `/api/database-monitor/analytics-summary.json` gaf daardoor vóór de fix exact `total_events: 100000` en slechts 35 echte affiliateklikken (28 direct, 7 zoek), terwijl de database veel meer rijen bevatte. Dat was een leesfout, geen klikdaling.

**Oplossing.** `fetchAllAnalyticsRows()` haalt alle rijen op met keyset-paginering op `id` (aflopend, batches van 25.000, zonder bovengrens). `getOutboundTelemetrySummary()` telt rijen apart en voegt `telemetry_read` toe met `complete`, `rows_read`, `db_row_count`, `row_cap_applied: false` en `pagination: 'id_keyset_desc'`. De gerichte unittest gebruikt 100.005 rijen en bewijst dat alle rijen zonder duplicaten en zonder cap worden gelezen.

**Aanvullende correctie (PR #455).** De samenvatting sneed `by_model_ctr` na sortering af op de eerste 60 modellen. Daardoor ontbraken modelrijen zonder affiliateklikken (waaronder gevraagde modellen zoals MS 261, MS 170 en BR 600) en waren eigen modelweergaven onvolledig. De cap is verwijderd; productie retourneert nu **652 modelrijen**. De Database Monitor-template toont nog steeds zelf de bovenste 10.

**Productiecontrole na deploy `ddf9369`:** `telemetry_read: {complete: true, rows_read: 496328, db_row_count: 496328, row_cap_applied: false, pagination: 'id_keyset_desc'}`; totaal 496.328 gebeurtenissen, 496.321 echte productiegebeurtenissen, 7 test-/botgebeurtenissen, 2 testaffiliateklikken en **2.887 echte affiliateklikken** (91 direct, 2.796 zoek). Response: HTTP 200, 47.653 bytes, **19,0 seconden**. Die 19 seconden is een aandachtspunt voor de monitorroute: de meting is volledig, maar de verwerking leest nu ~496k rijen per aanroep; SQL-aggregatie of caching is een logische vervolgoptimalisatie. De affiliate-linkroutes zelf zijn niet geraakt.

### C.2 Attributie op alle runtime affiliate-URL's

- Nieuw `src/affiliate/Attribution.js` met `withAffiliateAttribution`, `buildAffiliateSubId`, `getMarketplaceDisplayName` en `localizeMarketplaceLabel`.
- Amazon: voegt `ascsubtag` toe aan https-URL's op Amazon-hosts, met behoud van bestaande `tag`, ASIN en query; eBay: voegt `customid` toe aan https-URL's op eBay-hosts, met behoud van `campid`, `mkrid` en bestaande query. Bestaande niet-lege sub-ID's blijven ongewijzigd; de functie is idempotent (geen dubbele parameter), laat fragmenten intact en wijzigt geen niet-ondersteunde of http-URL's.
- Sub-ID-formaat: `sd_az_<nl|de>_<pagetype>_p<onderdeel>_<plaatsing>_<d|s>` respectievelijk `sd_eb_...`; bepaald door provider, marktplaats, paginatype, onderdeelnummer, optioneel model, plaatsing en linktype (direct `d`/zoek `s`). Geen persoonsgegevens, geen willekeurige ID's, lengte begrensd op 100 tekens.
- Toegepast in `MarketplaceButtons.js`, `PartDetailPageTemplate.js`, `GuidePageTemplate.js`, `ModelPageTemplate.js` en `IntentPageTemplate.js`, zodat runtime-links op model-, onderdeel-, gids- en intentiepagina's dezelfde attributie krijgen.
- Bestaande CTA-copy is exact behouden. Waar de knoptekst de marketplace niet al noemde, is een aparte zichtbare domeinbadge toegevoegd (`data-cta-marketplace`, bijvoorbeeld `Amazon.nl`, `Amazon.de`, `eBay.nl`, `eBay.de`); labels die de marketplace al noemen zijn gelokaliseerd zonder de oude formulering te breken. In de auditset zijn **854** van de 1.076 ankers voorzien van de nieuwe badge; alle 1.076 hebben attributie.

### C.3 Tests, contracten en CI

- Nieuw `tests/phase128_affiliate_attribution_revenue.test.js` met 5 tests: Amazon `ascsubtag`/eBay `customid` zonder wijziging van tag/campagne; behoud van bestaande sub-ID's, fragmenten en ongeldige URL's; deterministische niet-persoonlijke sub-ID met 100-tekengrens; marketplace-label/badge en behoud van CTA-copy; volledige telemetrielezing boven 100.000 rijen.
- Bestaande contracttests zijn uitsluitend aangepast voor de nieuwe sub-ID-parameter en de allowlist van de nieuwe testfile; de bestaande ASIN-, marktplaats-, `tag`- en `campid`-asserties zijn behouden. Archieftellers in Fase 122/124/125/126 bijgewerkt van 11.379 naar 11.381 ACTIVE en van 4.336 naar 4.338 unieke onderdelen.
- Lokale gerichte controles: `node --check`, `git diff --check`, `npm run test:gate` 7/7, Phase 128-tests 5/5; eerdere gerichte sets voor de hoofdwijziging 118/118 en na main-merge 29/29. De volledige suite is via GitHub Actions gedraaid, niet lokaal herhaald.
- CI: PR #452 run `50568024401` 10/10 groen op head `3cf907ce`; PR #455 run `50569289533` 10/10 groen op head `52814397` (quality-gate, 6 contractshards, aggregator `node-contract-tests`, browser-e2e en trust-audit).

## D. Koopdekking, attributie en commerciële prioriteiten

### D.1 Attributie-audit vóór en na

De audit (`scripts/phase128_attribution_audit.mjs`) controleert publieke HTML op 41 vaste pagina's (11 NL-modelpagina's, 11 DE-modelpagina's, 8 NL-ondergedelen, 8 DE-ondergedelen, 3 NL-discoverypagina's). Hij opent geen affiliate-bestemmingen. 40 pagina's gaven HTTP 200; de ene 404 is de bekende `/de/ersatzteil/11231401200/` (bestaande toestand, niet door deze fase veroorzaakt).

| Meting | Vóór (`attribution_audit_before.json`) | Na (`attribution_audit_after.json`, deploy `ddf9369`) |
|---|---:|---:|
| Pagina's / HTTP 200 | 41 / 40 | 41 / 40 |
| Totaal ankers | 1.076 | 1.076 |
| Direct / zoek | 803 / 273 | 803 / 273 |
| Verdeling providers | Amazon 485, eBay 591 | Amazon 485, eBay 591 |
| Verdeling marktplaatsen | eBay.nl 315, Amazon.nl 302, Amazon.de 183, eBay.de 276 | idem |
| Amazon juiste `tag`, 0 fout/ontbrekend/dubbel | 485 / 0 | 485 / 0 |
| Amazon met geldige `ascsubtag` | 0 | 485 (0 ontbrekend, 0 dubbel) |
| eBay juiste `campid` en `mkrid` | 591 / 591 | 591 / 591 |
| eBay met geldige `customid` | 0 | 591 (0 ontbrekend, 0 dubbel) |
| Attributie-gereed | 0 / 1.076 | **1.076 / 1.076 (100%)** |
| Nieuwe zichtbare domeinbadges | 0 | 854 |

Groepen na de fix: `model_nl` 11 pagina's/265 ankers (265 direct, 0 zoek); `model_de` 11/377 (326 direct, 51 zoek); `part_nl` 8/30 (22/8); `part_de` 8 pagina's waarvan 7 HTTP 200/14 ankers (6/8); `discovery_nl` 3/390 (184/206). Alle ankers in alle groepen zijn attributie-gereed. De nieuwe badges zijn een aanvulling op de bestaande knoppen; er zijn geen URL's, categorische structuur of SEO-templates herschreven.

### D.2 Gerichte live eBay-dekking binnen de bestaande pipeline

Op 20 december zijn 14 GSC-prioriteitsonderdelen (MS 200, MS 201, MS 261/KM 111) via de bestaande eBay Browse-pipeline live onderzocht. Quotum vóór: 4.590 resterend (limiet 5.000, gebruikt 410); cap 75 calls, veiligheidsreserve 120. Uitgevoerd: **63 calls** (56 search + 7 getItem), 0 API-fouten, 0 HTTP 429; quotum daarna 4.530 (gebruikt 470).

| Uitkomst van de 14 onderzochte onderdelen | Aantal |
|---|---:|
| `ACCEPT` → add-only ACTIVE geïmporteerd | 2 |
| `REVIEW` / `NEEDS_EVIDENCE` (5 onderdelen, 8 kandidaten) | 5 onderdelen / 8 kandidaten |
| `REJECT` door bestaande engine | 6 onderdelen |
| `NO_LISTING_FOUND` | 1 onderdeel |
| Kandidaten totaal door engine afgewezen (niet gepromoveerd) | 94 |

Er zijn **0 bestaande `NEEDS_EVIDENCE`-kandidaten automatisch gepromoveerd**, **0 bestaande ACTIVE-aanbiedingen verwijderd of gewijzigd**, en de 847 bestaande `NEEDS_EVIDENCE`-kandidaten zijn niet kunstmatig geactiveerd. Van de 500 GSC-prioriteitsonderdelen waren 27 vóór de live run al koopbaar (de oude vlag `has_direct_buy_link: false` uit Fase 119 was verouderd); daarom was de ongelinkte stand 473 vóór en 471 na de import, niet 500 → 471.

**Twee nieuwe ACTIVE eBay.de-aanbiedingen (add-only):**

| Onderdeel | Titel / MPN | Item-ID | Prijs | Modellen (GSC) | GSC-positie / impressies |
|---|---|---|---:|---|---|
| `11411214730` | STIHL REGELMEMBRANE, MPN 1141 121 4730 | `v1|375691741358|0` | € 16,96 | KM 111, MS 261 | rang 370, 63 impressies, 0 klikken |
| `11456402050` | STIHL SATZ KETTENRAD, MPN 1145 640 2050 | `v1|356117046787|0` | € 35,58 | MS 201 | rang 309, 58 impressies, 0 klikken |

Beide zijn exacte MPN-matches, alleen DE-levering (`ships_to_nl: false`), dus DE-only zichtbaar. Productie: beide `/de/ersatzteil/...`-pagina's HTTP 200 met item, `campid`, geldige `mkrid`, `customid` en eBay.de-badge (eerst gecontroleerd na deploy `617e9ea`; de data en templates zijn in de einddeploy `ddf9369` ongewijzigd en de eindaudit bevestigt dezelfde dekking). Het archief groeide van 11.379 naar 11.381 ACTIVE (4.336 → 4.338 unieke onderdelen); de evidence registry groeide met 3 items en 4 vernieuwde items. Een data-diff tegen HEAD bevestigde: precies 2 nieuwe ACTIVE offers, 0 verwijderd, 0 gewijzigd.

**GSC-prioriteit 500 — resterende top 10 zonder kooplink:** `11251224200` (rang 1, 439 impressies, 4 klikken), `11141227400` (3, 381, 3), `00009890814` (4, 364, 3), `92910210121` (5, 246, 3), `11231229000` (6, 298, 2), `11291223001` (7, 244, 3), `11291226802` (9, 212, 3), `00001227101` (10, 276, 1), `00009741200` (11, 305, 0), `11131210800` (13, 155, 3). Dit zijn meetwaarden uit de bestaande query-export (2–29 nov, alleen query-dimensie), geen garantie op toekomstige omzet.

**Commerciale prioritering voor de volgende golf.** Op gemeten GSC-impressies staan sommige niet-gevraagde modellen hoger dan gevraagde modellen: MS 210 (126 impressies, 1 klik, 42 onderdelen zonder kooplink), BG 86 (58 impressies, 1 klik, 37 zonder), MS 362 (47 impressies, 109 zonder) en MS 880 (35 impressies, 69 zonder). Daarom worden deze als volgende kandidaten aanbevolen, zonder nu onbewezen kooplinks toe te voegen. De nieuwe aanbiedingen raken geen nieuwe modelfamilies: het gaat om extra dekking binnen bestaande prioriteitsmodellen MS 261/KM 111 en MS 201.

### D.3 Dekking en modelroutes per gevraagd model

De bestaande modelroutes (11 NL- en 11 DE-modelpagina's) zijn ongewijzigd behouden; er zijn geen nieuwe model-URL's of SEO-structuur toegevoegd. De verbetering op die routes is attributie op alle knoppen en de domeinbadge. De tabel gebruikt productiesnapshot vóór (`coverage_public_before.json`/audit before) en na (`buyable-parts.json`/audit after, deploy `ddf9369`). GSC = bestaande export 2–29 nov (alleen query-dimensie; modellen zonder vermelding hebben geen GSC-modeldekking). Eigen views/clicks = volledige first-party read, samengevoegd over labelvarianten (zoals `MS 261`, `ms_261`, `ms-261`); dit is diagnostiek, geen bewezen mensenaantal of omzet.

| Model | GSC impr/klik | Fitmentonderdelen | Koopbaar vr→na | NL vr→na | DE vr→na | Zonder kooplink na | Dekking | Modelpagina NL (dir/zoek) | Modelpagina DE (dir/zoek) | Eigen views/clicks ná fix |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| MS 170 | 22 / 0 | 248 | 206→206 | 206→206 | 174→174 | 42 | 83,1% | 30 / 0 | 37 / 4 | 323 / 6 |
| MS 200 | 75 / 1 | 260 | 220→220 | 219→219 | 175→175 | 40 | 84,6% | 19 / 0 | 29 / 6 | 172 / 0 |
| MS 230 | 2 / 0 | 280 | 246→246 | 246→246 | 184→184 | 34 | 87,9% | 28 / 0 | 32 / 4 | 250 / 0 |
| MS 250 | 9 / 1 | 276 | 241→241 | 241→241 | 179→179 | 35 | 87,3% | 25 / 0 | 31 / 4 | 254 / 21 |
| MS 261 | 62 / 0 | 358 | 268→**269** | 267→267 | 198→**199** | 89 | 75,1% | 23 / 0 | 30 / 6 | 411 / 8 |
| MS 440 | 111 / 0 | 277 | 238→238 | 238→238 | 200→200 | 39 | 85,9% | 26 / 0 | 35 / 4 | 223 / 10 |
| MS 461 | 27 / 0 | 263 | 219→219 | 219→219 | 176→176 | 44 | 83,3% | 26 / 0 | 28 / 4 | 208 / 10 |
| 044 | n.v.t. | 343 | 293→293 | 293→293 | 237→237 | 50 | 85,4% | 25 / 0 | 30 / 5 | 261 / 138 |
| 066 | n.v.t. | 330 | 278→278 | 278→278 | 192→192 | 52 | 84,2% | 22 / 0 | 24 / 5 | 199 / 3 |
| BR 500 | 31 / 0 | 242 | 180→180 | 180→180 | 84→84 | 62 | 74,4% | 21 / 0 | 26 / 4 | 66 / 146 |
| BR 600 | 89 / 0 | 239 | 183→183 | 183→183 | 93→93 | 56 | 76,6% | 20 / 0 | 24 / 5 | 316 / 9 |

Toelichting: de nieuwe DE-aanbieding `11411214730` valt onder MS 261/KM 111 en verklaart de +1 koopbaar/DE bij MS 261; `11456402050` valt onder MS 201 (niet in de gevraagde tabel) en verklaart de tweede nieuwe koopmogelijkheid. De NL-pagina's hebben uitsluitend directe koopankers; DE-pagina's hebben daarnaast bestaande zoekfallbacks (51 ankers), alle geattribueerd. Eigen all-time modelcijfers zijn sterk vertekend door de historische periode en oude labels (bijvoorbeeld 044 met 138 klikken en BR 500 met 146 klikken zonder betrouwbare noemer); ze zijn niet als CTR of conversie geïnterpreteerd. De recente vensters zijn bruikbaarder: 28 dagen 97 klikken (82 direct/15 zoek), 7 dagen 39 (32/7), 24 uur 6 (6 direct).

## E. Effectmeting en KPI's

### E.1 Vergelijkbare vóór/na-metingen

Alleen metingen met dezelfde definitie zijn hieronder vergeleken. De sprong in het aantal getelde klikken (35 → 2.887) is een herstel van de meetdekking, geen bewezen stijging van bezoekersklikken.

| KPI | Vóór | Na (productie `ddf9369`, 20 dec 02:22Z) | Duiding |
|---|---:|---:|---|
| `telemetry_read.complete` / gelezen rijen | afgekapt op 100.000 | **true / 496.328 = db_row_count** | geen cap meer; 0 rijen overgeslagen |
| Eerste-partij affiliateklikken (huidige read) | 35 (subset nieuwste 100k) | **2.887** (91 direct, 2.796 zoek) | herstel van leesfout; geen groei-claim |
| Historische eerste-partij t/m 16 dec | 2.878 (82 direct/2.796 zoek) | 2.887 (91/2.796) | +9 directe klikken na 16 dec; geen officiële mensentelling |
| Laatste 28 dagen | n.v.t. (niet volledig leesbaar) | 97 (82 direct/15 zoek; 0,08% per eigen paginaweergave) | diagnostisch; geen organisch bezoekersaantal |
| Laatste 7 dagen / 24 uur | n.v.t. | 39 (32/7) / 6 (6/0) | idem |
| Amazon-ankers met geldige `ascsubtag` | 0 / 485 | **485 / 485** | attributie 100% |
| eBay-ankers met geldige `customid` | 0 / 591 | **591 / 591** | attributie 100% |
| Attributie-gereed totaal | 0 / 1.076 | **1.076 / 1.076** | geen ontbrekende/verkeerde/dubbele waarden |
| Zichtbare domeinbadges in audit | 0 | 854 | aanvulling op bestaande CTA-copy |
| ACTIVE-aanbiedingen totaal | 17.527 | **17.529** | +2 eBay.de |
| Unieke koopbare onderdelen | 7.775 | **7.777** | +2 DE-only |
| NL-uniek / DE-uniek / beide | 7.631 / 3.916 / 3.772 | **7.631 / 3.918 / 3.772** | NL unchanged; DE +2 |
| NL-only / DE-only | 3.859 / 144 | **3.859 / 146** | DE-only +2 |
| Amazon ACTIVE / unieke onderdelen | 3.600 / 2.180 | **3.600 / 2.180** | ongewijzigd |
| eBay ACTIVE / unieke onderdelen | 13.927 / 6.309 | **13.929 / 6.311** | +2 ACTIVE / +2 onderdelen |
| GSC-prioriteit zonder kooplink | 473 (van 500) | **471** | 2 nieuw gelinkt; 27 waren al koopbaar |
| Officiële omzet/commissie | Amazon 2 nov–1 dec: € 3,54; 17 dec: € 3,54 (periode onbekend); eBay: geen export | geen nieuwe officiële cijfers beschikbaar | **geen omzetstijging meetbaar of geclaimd** |

### E.2 KPI's die niet meetbaar zijn

- **Organische bezoekers per landingspagina:** `NOT_MEASURED` — geen live GA4/GSC-koppeling of export met landingspagina-sessies; de 17-december GA4-dag (18 sessies) is geen volledige organische reeks.
- **Affiliateklikratio per organische bezoeker:** niet vergelijkbaar — first-party paginaweergaven zijn geen organische sessies. De verhouding 1,52% (all-time) en 0,08% (28 dagen) is alleen klik per eigen paginaweergave.
- **Omzet per 100 bezoekers:** `NOT_MEASURABLE` — noemer ontbreekt. Alleen de officiële omzet per 100 Amazon-klikken is te berekenen: € 0,19 (2 nov–1 dec) en € 0,22 (17-decemberoverzicht, periode onbekend).
- **Omzet per model of onderdeel:** `NOT_ATTRIBUTABLE` — geen officiële commissie-export met `ascsubtag`/`customid` of modeldimensie.
- **eBay officiële klikken/transacties/commissies:** `NOT_AVAILABLE` — geen EPN-export in de workspace.
- **Echte conversiestijging of extra omzet:** niet gemeten. De attributie-infrastructuur maakt de meting in toekomstige officiële rapporten mogelijk; deze fase kan nog geen effect bewijzen. De officiële Amazon-basis (2 nov–1 dec: 1.913 klikken, 2 bestellingen, € 3,54) en de 17-decemberstand zijn niet veranderd door deze deploy.
- **GSC-context:** de beschikbare export (2–29 nov) bevat 318 queryrijen, 143 klikken en 4.002 impressies, alleen op query-dimensie. Hij is gebruikt voor prioritering, niet voor modelconversie of URL-conversie. De GSC-cijfers zijn dus context, geen bewijs van extra koopgedrag.

## F. Reproductie, release en resterende blokkades

### F.1 PR's, CI en productie

| Release | Head-SHA | Squash-commit op `main` | CI | Productie |
|---|---|---|---|---|
| PR #452: hoofdwijziging telemetrie, attributie, badges en eBay.de-dekking | `3cf907ce0c21676b767c5a687e6ba907ad8c3973` | `617e9ea25940a6ee479ebd3d2d90d548cecfaa0b` | run `50568024401`, 10/10 groen | deploy 02:09:36Z; `/api/version` = `617e9ea`; audit 02:09:53Z |
| PR #455: volledige `by_model_ctr` zonder top-60-cap | `5281439747686d91612ed0d5dc9996e1393be23a` | `ddf9369ba08111917be510d417f23b979e62a056` | run `50569289533`, 10/10 groen | deploy waargenomen 02:22:13Z; audit 02:22:48Z |

**Eindcontrole productie (`ddf9369`, 20 dec 2026):**

- `/api/version`: HTTP 200, commit `ddf9369ba08111917be510d417f23b979e62a056`, branch `main`, `environment: production`, database `connected: true`, `persistent: true`, `path_type: persistent_disk`, `analytics_schema_ready: true`, `schema_version: 4`, `last_error: null`.
- Homepage `/`: HTTP 200, 237.194 bytes. `buyable-parts.json`: HTTP 200, 2,9 s, 538.819 bytes, 7.777 unieke koopbare onderdelen, 17.529 ACTIVE. `analytics-summary.json`: HTTP 200, 19,0 s, 47.653 bytes, `telemetry_read.complete: true`, 496.328 rijen, 652 modelrijen.
- Eindaudit `output/phase128/attribution_audit_after.json`: 41 pagina's (40 HTTP 200, 1 bekende 404), 1.076 ankers, 1.076 attributie-gereed, 0 ontbrekend/verkeerd/dubbel, 854 badges, `affiliate_links_opened: false`.
- Nieuwe DE-pagina's `/de/ersatzteil/11411214730/` en `/de/ersatzteil/11456402050/`: HTTP 200, 1× `campid=5339245312`, 1× `mkrid=707-53477-19255-0`, 1× `customid=sd_eb_de_...`, 1× `data-cta-marketplace="ebay.de"` per pagina (gecontroleerd op publieke HTML; geen affiliate-bestemming geopend).

### F.2 Herhaalbaarheid en bewijsbestanden

- `output/phase128/attribution_audit_before.json` (productie `eba214c8`) en `attribution_audit_after.json` (productie `ddf9369`): publieke HTML-audit, read-only.
- `output/phase128/analytics_summary_after.json`: productie-API-antwoord met volledige telemetrielezing en 652 modelrijen.
- `output/phase128/commercial_analysis.json`: gegenereerd met `node scripts/phase128_commercial_analysis.mjs --after-audit=output/phase128/attribution_audit_after.json --buyable-after=/tmp/buyable-parts-after.json --out=output/phase128/commercial_analysis.json`.
- `output/phase128/coverage_*.json`: live eBay-selectie, run store, quota vóór/na, live resultaten, importbewijs en checkpointbestanden. De audit- en analysedata zijn in de docs-PR meegecommit; scripts staan in `scripts/phase128_attribution_audit.mjs` en `scripts/phase128_commercial_analysis.mjs`.
- Er zijn geen echte affiliate-bestemmingen geopend voor tests of audits; `affiliate_links_opened: false` staat in de audit. De 2 nieuwe DE-pagina's zijn alleen als publieke HTML opgevraagd (geen klik op de affiliate-link), dus de klikcijfers zijn niet kunstmatig verhoogd.

### F.3 Restblokkades en vervolgstappen

1. **Officiële Amazon-export:** vraag een PartnerNet-export met expliciete periode, tijdzone, tag- en `ascsubtag`-dimensie, inclusief DE-tag en besteld/verzonden/geretourneerd. Zonder periode blijft het 17-decemberoverzicht `NEEDS_EVIDENCE`.
2. **Officiële eBay EPN-export:** vraag klikken, transacties en commissies per `customid`/`campid` voor een afgebakende periode; momenteel `NOT_MEASURED`.
3. **GA4/GSC en logs:** haal een volledige GA4-export voor 8–17 december (events, bron/medium, consent) en GSC-data met pagina-/query-dimensie op; verstrek desnoods CDN-/Render-requestlogs. De Render API gaf eerder 401.
4. **Monitorprestaties:** de volledige `analytics-summary`-read duurt nu ~19 seconden bij 496k rijen. Optimaliseer later met SQL-aggregatie of caching; de attributie- en kooproutes zijn hiervan niet afhankelijk.
5. **Koopdekking:** 471 GSC-prioriteitsonderdelen blijven zonder kooplink; 8 eBay-kandidaten staan op `NEEDS_EVIDENCE` en worden niet zonder bewijs gepromoveerd. Volgende golf: MS 210, BG 86, MS 362 en MS 880 op basis van gemeten GSC-vraag.
6. **Menselijke klikken versus automatisering:** de historische 2.878/2.887 first-party klikken blijven een diagnosebron; de echte menselijke klik- en omzettelling kan pas worden gemeten met officiële rapporten en de nieuwe sub-ID's.
7. **Visuele controle:** deze agent heeft de productie-UI niet visueel in een browser bekeken. De HTML/HTTP-checks en CI `browser-e2e` zijn groen, maar de eigenaar wordt geadviseerd de nieuwe domeinbadges op NL/DE-model- en onderdeelpagina's (ook mobiel) visueel te controleren.
