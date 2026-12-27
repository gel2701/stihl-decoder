# Wave 10U — First Buy Coverage Acceleration Report

**Datum:** 2026-12-27
**Beleid:** Amazon Local Delivery First (`LOCAL_MARKETPLACE_DEFAULT`), nationale marketplace = standaard leveringsmarkt, grensoverschrijdend alleen met apart bewijs, Compatibility First / Activation First
**Productiecommit:** `2d1923554d19a269f4bdd7e0c1b153901859a689` (PR #562, CI 10/10 groen op head `b9d856df`, live `16:56:12Z`)
**Releases:** `wave10u1`–`wave10u3` (max 15 per release), **33/33 aanbiedingen geactiveerd** (29 unieke onderdelen)
**Basis vóór deploy (15:47:14Z):** `23.920` ACTIVE (`15.684` eBay / `8.236` Amazon; overlay `4.790`, registry `3.579`), `8.498` unieke koopbare onderdelen (`NL 7.747` / `DE 5.070` / beide `4.319`)
**Na deploy vóór apply (16:56:25Z, QA-schorsingen actief):** `23.910` ACTIVE (overlay `4.780`), `8.497` uniek (`NL 7.746` / `DE 5.070` / beide `4.319`)
**Na apply (16:58:22Z):** `23.943` ACTIVE (`15.684` eBay / `8.259` Amazon; overlay `4.813`, registry `3.579`), `8.498` unieke koopbare onderdelen (`NL 7.746` / `DE 5.084` / beide `4.332`), coverage `8.498/8.498/8.498`, discrepantie `0`

---

## 1. Samenvatting

- **Werkelijk nieuwe unieke koopbare onderdelen uit deze golf: 1** — `11447901700` (eerste kooplink, `amazon.de`). Daarnaast schrapte de individuele QA-schorsing van één bewezen fout aanbieding (`B0CG6QR5HM`, onderdeel `11484007100`) het enige koopbare onderdeel van dat onderdeel; netto t.o.v. de 15:47-baseline blijft het aantal unieke koopbare onderdelen daardoor **8.498 → 8.498 (0)**.
- **Nieuwe marktgerichte kooplinks:** **19 onderdelen** kregen een eerste `amazon.de`-marktplaatslink (23 eerste aanbiedingen op part|marketplace-niveau), waarvan **14 onderdelen** ook werkelijk nieuwe Duitse leveringsdekking kregen; bij **5 onderdelen** was DE al gedekt via bestaande eBay-levering (`LOCAL_MARKETPLACE_DEFAULT`). **14 onderdelen** kregen voor het eerst een Amazon-link. Nieuwe NL-marktplaatslinks: **0**.
- **ACTIVE-aanbiedingen:** **+23 netto** (`23.920 → 23.943`; overlay `4.790 → 4.780 → 4.813`): `+33` nieuwe release-aanbiedingen, `-10` individueel geschorste QA-aanbiedingen. Registry (`3.579`) en eBay (`15.684`) ongewijzigd.
- **Duitse dekking:** `DE 5.070 → 5.084` (**+14**), beide markten `4.319 → 4.332` (**+13**), alleen NL `3.428 → 3.414` (`-14`), alleen DE `751 → 752` (`+1`); NL `7.747 → 7.746` (`-1`, uitsluitend door de QA-schorsing).
- **Afstand tot 50%:** doel `9.240` van `18.480` onderdelen; na afloop `8.498` koopbaar (**45,99%**), zero-buy `9.982`, **gat `742` onderdelen**. Zonder de bewezen QA-fout was het gat `741` geweest.
- **Wachtrij:** resterende `READY_FOR_ACTIVATION`-voorraad uit de archiefanalyse = **0**; de 4 resterende READY-rijen in de wachtrij vallen buiten deze golf. Na apply: `4.823` ACTIVE, `4` READY, `674` NEEDS_EVIDENCE, `3.346` DISCOVERED, `198` ALREADY_ACTIVE, `15` REJECTED (totaal `9.060`).
- **QA:** steekproef **137 van 4.448** Wave 10T-aanbiedingen; **10 concrete fouten** op **8 onderdelen** individueel geschorst via denylist; **geen** collectieve of part-level opschorting en **geen** nieuwe strengere bewijsvoorwaarden. Visuele koopknopcontrole NL (`42410074100`) en DE (`11224402201`) op desktop 1440×900 en mobiel 390×844: directe koopknop, juiste ASIN/tag, geen overflow, DE-disclaimer aanwezig.
- **Wave 10T-verklaring:** de 123 `FIRST_DE_BUY`-onderdelen (327 rijen) zijn gelabeld op de verouderde snapshot van 12:25Z; in de echte pre-apply-snapshot van 13:11Z hadden **82/123** al DE-dekking. Van de 41 echt NL-only onderdelen hadden er 36 alleen `amazon.nl`-rijen (leveren geen DE-dekking op) en wonnen exact de **5** onderdelen met een `amazon.de`-rij DE-dekking (`11224402201`, `11236401704`, `41401211605`, `42384300501`, `63367036900`). Deze golf gebruikt daarom altijd de actuele snapshot plus het marktplaatseffect van de kandidaat; de releasecategorie wordt bij herrun altijd uit de verse snapshot herberekend.

---

## 2. Beleid, prioritering en methode

- **Amazon Local Delivery First** blijft leidend: `amazon.nl` lokaal NL, `amazon.de` lokaal DE, overige marktplaatsen eigen land via `LOCAL_MARKETPLACE_DEFAULT`; grensoverschrijdend vereist apart vastgelegd bewijs. Waargenomen levering en `LOCAL_MARKETPLACE_DEFAULT` blijven gescheiden in de rapportage.
- **Actuele productie-buyable-snapshot vóór selectie:** `output/wave10u/prod/buyable_before.json` (15:47:14Z; `18.480` catalogusonderdelen, `8.498` koopbaar, NL `7.747`, DE `5.070`, beide `4.319`, ACTIVE `23.920`).
- **Commerciële volgorde:** eerste directe kooplink → eerste Duitse kooplink → eerste Nederlandse kooplink → eerste Amazon-link → GSC-prioriteit → onderhoud → extra aanbiedingen; de geselecteerde 33 aanbiedingen zijn vooraf handmatig op productidentiteit en bewijs gecontroleerd.
- **Geen beleidswijziging:** `COMPATIBILITY_REF_RE` en de matchingregels zijn ongewijzigd; geen versoepeling van Two-Gate, Route A/B/C of bewijsregels; geen bestaande ACTIVE-aanbiedingen verwijderd (behalve de 10 individueel bewezen QA-fouten).
- **Geen Codex Review** uitgevoerd.

## 3. Resterende Amazon-wachtrij en archiefherevaluatie

Uitgangspunt wachtrij 15:41Z: `9.027` rijen — `4` READY_FOR_ACTIVATION, `1.155` NEEDS_EVIDENCE, `2.863` DISCOVERED, `4.790` ACTIVE, `198` ALREADY_ACTIVE, `17` REJECTED.

| Bron | Resultaat |
| --- | --- |
| Bestaande archiefherevaluatie (`scripts/wave10u_first_buy_coverage.mjs`) | `9.023` rijen: `2.644` ALREADY_ACTIVE, `4.794` READY (waarvan `4.786` al in eerdere eigenaarrelease, `8` conflictrijen over `5` onderdelen), `1.530` NEEDS_EVIDENCE, `55` REJECTED; **verse READY buiten eerdere releases: 0** |
| NEEDS_EVIDENCE-verdeling in archief | `666` NL heeft al NL, `786` DE heeft al DE, `1` DE-only mist NL, `73` NL-only mist DE, `4` zero-buy; belangrijkste redenen: `PACKAGE_QUANTITY_MISMATCH 1.063`, `AMBIGUOUS_KIT_OR_ASSEMBLY 280`, `AMBIGUOUS_MULTIPLE_PART_NUMBERS 153`, `TITLE_MISSING_PART_NUMBER 32` |
| Search-hit-archief (37 bestanden) | `16.060` part\|marketplace\|asin-paren; `7.992` READY / `1.540` onderdelen (`FIRST_BUY_LINK 4/2`, `FIRST_DE_BUY 103/54`, `FIRST_NL_BUY 1/1`, `FIRST_AMAZON_LINK 139/72`, `PRIORITY_PART 176/40`, `EXTRA_OFFER 7.569/1.386`); `6.267` zonder reviewflags, `1.725` met veiligheidsflag |
| Gereviewde selectie | **33 aanbiedingen / 29 onderdelen** in 3 begrensde releases (`wave10u1` 15, `wave10u2` 15, `wave10u3` 3); categorieën: `FIRST_BUY_LINK 2`, `FIRST_DE_BUY 16`, `FIRST_AMAZON_LINK 4`, `PRIORITY_PART 11` |
| Uitvoering | Dry-run per release: `READY_FOR_ACTIVATION` 15/15/3; apply: `ACTIVE` 15/15/3; `already_active 0`, `needs_evidence 0`, `rejected 0` |

- De resterende NEEDS_EVIDENCE- en DISCOVERED-kandidaten zijn niet geforceerd: ontbrekend bewijs (pack-/kit-onduidelijkheid, meerdere onderdeelnummers, ontbrekend titelnummer) blijft eerlijk geblokkeerd. Er zijn geen extra live Amazon-bronnen gebruikt (Creators API `MISSING_ENV`, `amazon.nl`/`amazon.de` captcha → `SOURCE_UNAVAILABLE`, kennisbank `ACCESS_UNAVAILABLE`).
- De wachtrij na apply (`16:58:00Z`): totaal `9.060`; `ACTIVE 4.823` (+33), `READY_FOR_ACTIVATION 4`, `NEEDS_EVIDENCE 674` (-481), `DISCOVERED 3.346` (+483), `ALREADY_ACTIVE 198`, `REJECTED 15` (-2), `SOURCE_UNAVAILABLE 0`. Alleen de `+33 ACTIVE` komt uit de releases; de overige statusverschuiving komt uit de tussentijdse wachtrijvernieuwing.

## 4. Verklaring Wave 10T: 123 FIRST_DE_BUY versus beperkte DE-groei

| Peilmoment | Uniek | NL | DE | Toelichting |
| --- | ---: | ---: | ---: | --- |
| Verouderde analysestand `12:25:13.503Z` | `8.463` | `7.742` | `4.803` | Waarop Wave 10T de labels `FIRST_DE_BUY` berekende: `123` onderdelen / `327` rijen |
| Echte pre-apply `13:11:44.957Z` (`buyable_before_apply.json`) | `8.493` | `7.743` | `5.064` | **82/123** gelabelde onderdelen hadden al DE-dekking; nog **41** echt NL-only |
| Na Wave 10T-apply `14:29:54.567Z` | `8.498` | `7.747` | `5.070` | Exact de **5** onderdelen met een `amazon.de`-rij wonnen DE-dekking |

- Van de 41 onderdelen die op 13:11Z nog echt NL-only waren, hadden **36** uitsluitend `amazon.nl`-rijen; die voegen geen Duitse leveringsdekking toe. Vijf onderdelen hadden een `amazon.de`-rij (`11224402201`, `11236401704`, `41401211605`, `42384300501`, `63367036900`) en wonnen daardoor DE-dekking — samen met de nieuwe DE-onderdelen leidde dat tot de gemeten netto `+6` DE (inclusief `42827900301`) en `+5` unieke onderdelen.
- **Structurele les:** een label mag niet alleen op marktplaatsnaam of een oude snapshot leunen; het marktplaatseffect van de kandidaat en de actuele leveringsdekking moeten samen de categorie bepalen. In `scripts/wave10u_first_buy_coverage.mjs` wordt de categorie daarom uit de verse snapshot herberekend en overschrijft die herberekening het statische reviewlabel in releasekandidaten (extra commit `b9d856df`).

## 5. Gemeten productiegroei

| Metric | Vóór (15:47Z) | Na deploy, vóór apply (16:56Z) | Na apply (16:58Z) | Delta vs vóór |
| --- | ---: | ---: | ---: | ---: |
| ACTIVE-aanbiedingen totaal | `23.920` | `23.910` | `23.943` | **`+23`** |
| Amazon ACTIVE-aanbiedingen | `8.236` | `8.226` | `8.259` | `+23` |
| Amazon overlay-aanbiedingen | `4.790` | `4.780` | `4.813` | `+23` |
| Amazon registry-aanbiedingen | `3.579` | `3.579` | `3.579` | `0` |
| eBay ACTIVE-aanbiedingen | `15.684` | `15.684` | `15.684` | `0` |
| Unieke koopbare onderdelen | `8.498` | `8.497` | `8.498` | **`0`** (ruw `+1`, QA `-1`) |
| NL-koopbare onderdelen | `7.747` | `7.746` | `7.746` | `-1` |
| DE-koopbare onderdelen | `5.070` | `5.070` | `5.084` | **`+14`** |
| Beide markten | `4.319` | `4.319` | `4.332` | **`+13`** |
| Alleen NL | `3.428` | `3.427` | `3.414` | `-14` |
| Alleen DE | `751` | `751` | `752` | `+1` |
| Coverage store/publicatie/unie | `8.498/8.498/8.498` | `8.497/8.497/8.497` | `8.498/8.498/8.498` | discrepantie `0` |
| Zero-buy onderdelen | `9.982` | `9.983` | `9.982` | `0` |
| Gat tot 50% (`9.240`) | `742` | `743` | `742` | `0` |

- **Eerst koopbaar:** `11447901700` (`+1` uniek, DE). **Verloren door QA-schorsing:** `11484007100` (`-1` uniek, NL). Netto uniek daarom gelijk aan de basis.
- **Nieuwe marktgerichte kooplinks:** `19` onderdelen met een eerste `amazon.de`-link (23 eerste aanbiedingen, waarvan 4 extra ASIN-varianten op onderdelen die de marktplaats nog niet hadden); **14** daarvan leverden nieuwe DE-leveringsdekking, **5** waren al DE-gedekt via eBay (`11283500850`, `11447908100`, `11457901024`, `59108904500`, `42411404404`). **0** nieuwe NL-marktplaatslinks; 10 release-aanbiedingen waren extra aanbiedingen op onderdelen die de marktplaats al hadden (`PRIORITY_PART`).
- **Eerste Amazon-link:** `14` onderdelen (`11447901700`, `11071911201`, `11181200601`, `11231602001`, `11293500806`, `11441412300`, `11447901702`, `11447922901`, `40027133003`, `42240071012`, `11283500850`, `11447908100`, `11457901024`, `59108904500`).
- **0 bestaande koopbare onderdelen of leveringsmarkten verloren** door de release zelf; het enige verlies (`11484007100`) is de individuele QA-schorsing van een bewezen verkeerde aanbieding.

## 6. Kwaliteitscontrole Wave 10T (risicogestuurde steekproef)

Populatie: `4.448` Wave 10T-aanbiedingen (`amazon.nl 2.177`, `amazon.de 2.271`; categorieën `FIRST_BUY_LINK 6`, `FIRST_DE_BUY 327`, `FIRST_AMAZON_LINK 24`, `PRIORITY_PART 184`, `EXTRA_OFFER 3.907`).

| Strata | Aantal |
| --- | ---: |
| Origineel STIHL | `160` |
| Aftermarket | `4.288` |
| Servicekit-listing | `128` |
| Multipack-listing | `880` |
| Description-only match (onderdeelnummer niet in titel) | `441` |
| Onderdeelnummer in titel | `4.007` |
| Onderdeelnummer nergens gevonden | `0` |
| Andere catalogus-onderdeelnummers in listing | `517` |
| Engine nu niet-READY / conflict | `0 / 0` |

Steekproef: **137 aanbiedingen** (6 alle FIRST_BUY_LINK, 30 description-only, 20 FIRST_DE_BUY, 15 FIRST_AMAZON_LINK, 15 PRIORITY_PART, 25 servicekits, 25 multipacks, 25 aftermarket, 25 origineel, 25 met andere onderdeelnummers; overlappen gededupliceerd). Heuristische flags (multipack, andere onderdeelnummers) zijn reviewprikkels, geen oordeel; multipacks en samengestelde kits die het exacte doelonderdeel bevatten blijven toegestaan.

**10 concrete bewezen fouten op 8 onderdelen, individueel geschorst** in `data/affiliate/amazon_qa_suspended_offers.json` via `src/affiliate/AmazonQaSuspensions.js` (filter bij overlay- en registry-lezen; geen collectieve of part-level opschorting, geen nieuwe regel):

| Onderdeel | Marketplace | ASIN | Reden | Bewijs in kort |
| --- | --- | --- | --- | --- |
| `30030006113` | `amazon.nl` | `B01AAWVNA8` | `WRONG_PRODUCT_TYPE` | 3 zaagkettingen 16" i.p.v. 16"-zaagblad `3003 000 6113` |
| `11484007100` | `amazon.nl` | `B0CG6QR5HM` | `WRONG_PRODUCT_TYPE` | Bobine/ontstekingsmodule i.p.v. bougiedop `1148 400 7100` |
| `11480302015` | `amazon.de` | `B0HQ73YDMK` | `WRONG_PRODUCT_TYPE` | Kolbenringsatz i.p.v. 39 mm zuiger |
| `11480302015` | `amazon.de` | `B0HQ7DPFGX` | `WRONG_PRODUCT_TYPE` | Dubbele variant van dezelfde kolbenringsatz zonder zuiger |
| `42820071029` | `amazon.de` | `B0HH977CCG` | `WRONG_PRODUCT_TYPE` | Ventildeksel-dichtungssatz i.p.v. klepspeling-instelkit met voelermaat |
| `42820071029` | `amazon.de` | `B0HJQCJ8DB` | `WRONG_PRODUCT_TYPE` | Ventildeckeldichtung-satz zonder instelkit/voelermaat |
| `40087104301` | `amazon.de` | `B0GYXXZTSH` | `WRONG_PRODUCT_TYPE` | Trimmerkop + 3 draden i.p.v. AutoCut 2-2 line spool `4008 710 4301` |
| `11414004738` | `amazon.nl` | `B08JLN7YKV` | `PROVEN_INCOMPATIBILITY` | Oude `1141 400 1302`-coil; tekst zegt expliciet niet compatibel met `1141 400 4738` |
| `11301240800` | `amazon.de` | `B0FP2M5KDP` | `CONFLICTING_LISTING_EVIDENCE` | Titel ontstekingsspoel `1114 404 3200`, beschrijving 3 luchtfilters `1130 124 0800` |
| `11400302009` | `amazon.de` | `B0DNDJX937` | `WRONG_PRODUCT_TYPE` | 6-delige kolbenringstift-set zonder zuiger i.p.v. 47 mm zuiger |

**Gemeten effect van de QA-schorsingen na deploy (16:56Z, vóór apply):** overlay `4.790 → 4.780` (`-10`), uniek koopbaar `8.498 → 8.497` (`-1`, uitsluitend `11484007100`), NL `7.747 → 7.746` (`-1`), DE ongewijzigd `5.070`. `11414004738` verloor alleen de `amazon.nl`-marktplaats en hield eBay.de/eBay.nl en NL/DE-levering; de overige geschorste aanbiedingen hadden nog een geldige andere aanbieding of dekking, dus geen extra uniek verlies. **Geen collectieve opschorting en geen nieuwe strengere bewijsvoorwaarden.**

**Visuele koopknopcontrole** (`output/wave10u/qa/visual_check.json`, screenshots in `output/wave10u/qa/visual/`), volledige browser, desktop `1440×900` en mobiel `390×844`:

- NL `/onderdeelnummer/42410074100/`: directe link "Amazon.nl Bekijk op Amazon ↗", ASIN `B0FBMFKFCQ`, tag `srihldecoder2-21`, `rel="sponsored nofollow noopener"`, `target="_blank"`, DE-zoekfallback, geen horizontale overflow; desktop- en mobiel beeld visueel akkoord (Direct bestellen-box).
- DE `/de/ersatzteil/11224402201/`: directe link "🛒 Bei Amazon ansehen Amazon.de ↗", ASIN `B0HNZP2B9Z`, tag `srihldecode00-21`, `rel="sponsored nofollow noopener"`, `target="_blank"`, eBay-zoekfallback, geen overflow; mobiel beeld visueel akkoord met disclaimer "Amazon.de gilt als Marktplatz für Deutschland; Lieferung ist damit nicht bestätigt".

## 7. eBay-afstemming en werkvoorraad

- `output/wave10u/EBAY_WORKSTOCK_COORDINATION.json` en `output/wave10u/ebay_zero_buy_workstock.json`: `9.982` zero-buy-onderdelen geëxporteerd voor afstemming; **30** stale `NO_BUY_LINK`-rijen (250 zichtbare) bleken inmiddels koopbaar; **254** open NEEDS_EVIDENCE-items liggen op inmiddels koopbare onderdelen en zijn niet opnieuw als zoekopdracht aangeboden.
- Autonome eBay-dagrun en quotumvoorwaarden **ongewijzigd**: daglimiet `5.000`, veiligheidsreserve `400`, batch/verbruiksbudget `1.400`; dagrun 27-12 (ledger `52105277413`) bleef `1.394` calls, `105` nieuwe ACTIVE, `127` eerste DE-koopbare onderdelen. Geen dubbele zoekinspanning en geen wijziging aan eBay-registers of -regels.

## 8. Beperkingen en open punten

- Geen extra live Amazon-bron gebruikt: Creators API `MISSING_ENV`, live `amazon.nl`/`amazon.de` captcha → `SOURCE_UNAVAILABLE`, kennisbank `ACCESS_UNAVAILABLE`. Bewijsverrijking komt uit bestaande archieven, officiële handleidingen en technische productinformatie.
- QA is een risicogestuurde steekproef van 137 aanbiedingen; er is geen volledige hercontrole van alle 4.448 Wave 10T-aanbiedingen uitgevoerd. Vervolgkandidaten buiten de steekproef blijven onder de bestaande regels staan tot concreet bewijs.
- De 4 resterende `READY_FOR_ACTIVATION`-rijen in de wachtrij zijn niet in deze golf meegenomen; de `674` NEEDS_EVIDENCE- en `3.346` DISCOVERED-rijen vereisen aanvullend bewijs.
- De QA-schorsing van `B0CG6QR5HM` kostte 1 uniek koopbaar onderdeel (`11484007100`); dit is bewust geaccepteerd omdat de aanbieding aantoonbaar het verkeerde product leverde.
- Geen Codex Review; geen nieuwe dependencies toegevoegd.

## 9. Afstand tot 50%

Catalogus `18.480` onderdelen → 50%-doel `9.240`. Na afloop `8.498` uniek koopbaar = **45,99%**; zero-buy `9.982`; **restafstand `742` onderdelen**. De golf voegde 1 nieuw uniek koopbaar onderdeel toe en verloor 1 door de bewezen QA-fout, zodat de netto afstand gelijk bleef; DE-koopbaarheid groeide met 14 onderdelen en het aantal marktgerichte `amazon.de`-links met 19 onderdelen.

## 10. Release, CI en bewijs

| Onderdeel | Bewijs |
| --- | --- |
| Releasevoorbereiding, analyse, eBay-afstemming | PR #562, commit `7990d47d` |
| QA-steekproef, individuele schorsingen, testfix | commit `5c64d77a` |
| Wave 10T pre-apply-snapshot + visuele controle | commit `d13fe6a7` |
| Herberekende releasecategorie uit verse snapshot | commit `b9d856df`, CI 10/10 groen |
| Squash-merge / productie | PR #562 squash `2d1923554d19a269f4bdd7e0c1b153901859a689`; `/api/version` live `16:56:12Z` |
| Productie-apply | `output/wave10u/prod/apply_wave10u1..3_{dry,apply}.json`: dry `READY 15/15/3`, apply `ACTIVE 15/15/3`; `wave10u_production_summary.json` |
| Peilingen | `buyable_before.json`, `coverage_before.json`, `buyable_after_deploy.json`, `coverage_after_deploy.json`, `buyable_after.json`, `coverage_after.json`, `queue_after.json` |
| Analyse / QA / visueel | `output/wave10u/analysis.json`, `EBAY_WORKSTOCK_COORDINATION.json`, `ebay_zero_buy_workstock.json`; `output/wave10u/qa/qa_sample.json`, `qa_findings.json`, `visual_check.json`, `visual/*.png` |
| Gerichte tests | `tests/wave10u_first_buy_coverage.test.js` 8/8; `phase59e1` 8/8; `phase114` 14/14; `phase116` 17/17; `npm run test:gate` 7/7; CI 10/10 (6 shards, trust-audit, browser-e2e, quality-gate, node-contract-tests) |
| Rapport / coördinatie | dit rapport + `docs/AGENT_COORDINATION.md` (§2, §3, §4, §5, §7.0n, §12) in de aansluitende docs-PR |
