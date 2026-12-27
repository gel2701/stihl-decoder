# Wave 10V — Commercial Gap Acquisition Report

**Datum:** 2026-12-27
**Beleid:** Amazon Local Delivery First (`LOCAL_MARKETPLACE_DEFAULT`), nationale marketplace = standaard leveringsmarkt, grensoverschrijdend alleen met apart bewijs, Compatibility First / Activation First, exacte onderdeelnummerreferentie (Route B), geen universele MPN/GTIN/ASIN-eis, `REJECTED` alleen bij bewezen fouten, bestaande correcte ACTIVE-aanbiedingen behouden
**Productiecommit:** `094359a7b532faaffa2e89e1dfb3f488ddeb4f53` (PR #565 squash; CI 10/10 groen op head `2b159a5706add3bfaa86db579f05cdb250f2d6b0`; live `19:40:00Z`)
**Releases:** `wave10v1` (`WAVE10V-OWNER-RELEASE-2026-12-27-R1`, 15) en `wave10v2` (`WAVE10V-OWNER-RELEASE-2026-12-27-R2`, 12); **27/27 aanbiedingen geactiveerd** over **21 unieke onderdelen**
**Productie vóór apply (19:28:07Z):** `23.943` ACTIVE (`15.684` eBay / `8.259` Amazon; overlay `4.813`, registry `3.579`), `8.498` unieke koopbare onderdelen (`NL 7.746` / `DE 5.084` / beide `4.332`)
**Productie na apply (19:41:03Z):** `23.970` ACTIVE (`15.684` eBay / `8.286` Amazon; overlay `4.840`, registry `3.579`), `8.498` unieke koopbare onderdelen (`NL 7.746` / `DE 5.093` / beide `4.341`), coverage `8.498/8.498/8.498`, discrepantie `0`

---

## 1. Samenvatting

- **Werkelijk nieuwe unieke koopbare onderdelen: 0.** Alle 21 onderdelen in de releases waren al koopbaar via een bestaande marktplaats of leveringsmarkt. De resterende archieven, NEEDS_EVIDENCE-ledger, supersessies, alternatieve ASIN's en de live eBay-run leverden geen nieuwe unieke onderdelen op. Het aantal unieke koopbare onderdelen blijft **8.498** (coverage **45,98%**, zero-buy **9.982**, gat tot 50% **742**).
- **Eerste marktgerichte kooplinks:** **4 onderdelen** kregen voor het eerst een Amazon-marktplaatslink (`00003500534`, `11211201618`, `11351459001`, `11410201203`), waarvan **2 onderdelen** als `FIRST_AMAZON_LINK` zijn gelabeld (`00003500534` op zowel `amazon.nl` als `amazon.de`, en `11211201618` op `amazon.de`). **9 onderdelen** kregen voor het eerst Duitse leveringsdekking (`11071911200`, `11073500500`, `11251602005`, `11351459001`, `11410201203`, `42443500407`, `96309511696`, `96400031190`, `96400031745`). Nieuwe NL-leveringsdekking: **0**.
- **ACTIVE-aanbiedingen:** **+27** (`23.943 → 23.970`): Amazon `8.259 → 8.286` (+27), overlay `4.813 → 4.840` (+27). eBay (`15.684`) en registry (`3.579`) ongewijzigd. **0** bestaande ACTIVE-aanbiedingen verwijderd; **0** verlies van koopbare onderdelen, leveringsmarkten of marketplaces.
- **Duitse dekking:** `DE 5.084 → 5.093` (+9), beide markten `4.332 → 4.341` (+9); NL `7.746` en alleen-NL `3.405` ongewijzigd (alleen-DE `752`).
- **Wachtrij:** de 4 `READY_FOR_ACTIVATION`-rijen zijn verklaard. Twee (`43141214700|amazon.de|B0F8N7VH7L`, `42827088703|amazon.de|B0H9ZSDFDW`) zijn volgens de actuele engine al `ALREADY_ACTIVE`; de wachtrijstatus was verouderd. Twee anderen (`11410201203|amazon.de|B0B8XBT7W4`, `42827016300|amazon.de|B0HRRCHZBR`) stonden in `wave10r2` maar werden onder de oude verzendregel nooit actief; onder de goedgekeurde Local Marketplace Default-policy zijn ze opnieuw `READY` en in `wave10v1`/`wave10v2` geactiveerd. Na apply: `4.850` ACTIVE, `2` READY (dezelfde verouderde al-actieve rijen), `674` NEEDS_EVIDENCE, `3.346` DISCOVERED, `198` ALREADY_ACTIVE, `15` REJECTED (totaal `9.085`).
- **QA (10 individuele schorsingen uit Wave 10U):** alle 10 zijn op onderbouwing gecontroleerd; de schorsingen blijven terecht. **7 van de 8 betrokken onderdelen** (9 aanbiedingen) blijven koopbaar via bestaande ACTIVE-aanbiedingen. Alleen `11484007100` verloor zijn enige koopmogelijkheid en blijft zero-buy: geen geldig vervangend aanbod gevonden in productie-archief, search-hit-archief, alternatieve ASIN's of eBay (checkpoint `NO_LISTING_FOUND`, 8/8 queries compleet, 0 actieve listings). Geen collectieve of part-level opschorting; geen extra bewijsregels toegevoegd.
- **Nieuwe commerciële acquisitie / werkvoorraad:** 523 zero-buy doelen opgebouwd uit de dual-market `NO_BUY_LINK`-wachtrij en GSC-prioriteit; 78 complete checkpoints overgeslagen (niet opnieuw gezocht); 445 doelen waren open/nieuw. **97 onderdelen live onderzocht** (82 prioriteitsdoelen met 1 query per marktplaats + 15 resterende serial4-doelen met de volledige 3-query-ladder), **530 HTTP-calls** (508 search + 22 `getItem`), **0 actieve kandidaten**. Resterende open werkvoorraad: **348 doelen**; 97 nieuwe checkpoints (`47 NO_LISTING_FOUND`, `24 REVIEW`, `26 REJECT`). Browse-quotum `3.140 → 2.620` remaining (limiet `5.000`, reserve `400`, batchbudget `1.400`, reset `2026-12-28T08:00Z`); autonome dagrun en quotumvoorwaarden ongewijzigd.
- **STIHL-affiliateprogramma:** alleen voorbereiding en hergebruikplan vastgelegd; status `PENDING_OWNER_PROGRAM_DATA`. Geen fictieve links, geen onbevestigde toegang en geen afzonderlijke nieuwe infrastructuur.

---

## 2. Beleid, prioritering en methode

- **Amazon Local Delivery First** is leidend: `amazon.nl` lokaal NL, `amazon.de` lokaal DE, overige marktplaatsen eigen land via `LOCAL_MARKETPLACE_DEFAULT`; grensoverschrijdend vereist apart vastgelegd bewijs.
- **Commerciële volgorde:** nieuwe unieke koopbare onderdelen → eerste marktgerichte kooplink → eerste DE/NL-levering → eerste Amazon-link → GSC-/onderhoudsprioriteit → extra correcte aanbieding.
- **Geen beleidswijziging:** `AmazonMatchingPolicy`, `AmazonContinuousEngine`, `AmazonContinuousQueue`, `AmazonEvidenceRecovery` en de eBay-engine zijn ongewijzigd. Elke releasekandidaat is lokaal én bij productie-apply opnieuw door de bestaande `evaluateAmazonCandidate()` beoordeeld.
- **Review-safety:** multipacks (`2er Pack`, `10 stücke`), kits/combinatiesets, verkeerde producttypes (startkap vs. ropes rotor, 100 m touw i.p.v. 2,7×910 mm, carburateur-sets) en de twijfelachtige single-versus-set HS45-mesrijen zijn handmatig uitgesloten. Bestaande conflicten (`49505100301`, `41440300400|B075GHJH5J`, `00006421206|B0GJTSM5CF`, `11216402001|B0BLGVNQPQ`, `12066421301|B0HRJ8B959`) en alle eerdere eigenaarrelease-keys blijven geblokkeerd.
- **Geen Codex Review; geen nieuwe dependencies; geen dubbele commerciële batches.**

## 3. Amazon-wachtrij: verklaring van de 4 READY-kandidaten

De read-only queue-inspectie (`GET /intern/amazon-continuous?queue_status=READY_FOR_ACTIVATION&queue_limit=50`, toegevoegd in PR #564) is na deploy uitgelezen (`output/wave10v/prod/queue_ready.json`, stand `19:27Z`).

| Key | Bewijs/status | Verklaring | Actie |
| --- | --- | --- | --- |
| `43141214700\|amazon.de\|B0F8N7VH7L` | titel "10 stücke Vergaser Dosierung Membran … 4314 121 4700"; queue `READY`, engine `ALREADY_ACTIVE` (`EXISTING_ACTIVE_OFFER_KEPT`) | aanbieding is al ACTIVE; queue-status is verouderd | niet opnieuw gereleased |
| `42827088703\|amazon.de\|B0H9ZSDFDW` | titel "VGOL Gebläse Vorderrohrschelle OEM 4282-708-8703 …"; queue `READY`, engine `ALREADY_ACTIVE` | aanbieding is al ACTIVE; queue-status is verouderd | niet opnieuw gereleased |
| `11410201203\|amazon.de\|B0B8XBT7W4` | cilinder- en zuigerset 44,7 mm voor MS271; stond in `wave10r2`; oude apply faalde op ontbrekend aanvullend verzendbewijs; nu `READY` onder `LOCAL_MARKETPLACE_DEFAULT` | eerdere release is nooit ACTIVE geworden; bestaand bewijs hergebruikt | opnieuw gereleased in `wave10v1`; **ACTIVE** |
| `42827016300\|amazon.de\|B0HRRCHZBR` | schuifring voor rugblazer BR450/BR700/BR800; exact `4282-701-6300`; stond in `wave10r2`; oude apply faalde op ontbrekend aanvullend verzendbewijs; nu `READY` | eerdere release is nooit ACTIVE geworden; bestaand bewijs hergebruikt | opnieuw gereleased in `wave10v2`; **ACTIVE** |

Na apply blijft de queue alleen de twee verouderde al-actieve rijen als `READY` tonen; die zijn niet nogmaals geactiveerd. De `674 NEEDS_EVIDENCE` en `3.346 DISCOVERED` zijn niet collectief geactiveerd: de daglimiet is verbruikt en de DISCOVERED-voorraad is niet geautomatiseerd doorgerekend. De bestaande archief-/search-hit-evaluatie toont voor die voorraad geen nieuwe veilige READY-kandidaten zonder handmatige producttypecontrole.

## 4. Releases en productie-effect

| Release | Approval | Kandidaten | Categorieën | Uitkomst dry | Uitkomst apply |
| --- | --- | --- | --- | --- | --- |
| `wave10v1` | `WAVE10V-OWNER-RELEASE-2026-12-27-R1` | 15 | FIRST_DE_BUY 12, FIRST_AMAZON_LINK 3 | 15/15 READY | 15/15 ACTIVE, 0 needs, 0 rejected |
| `wave10v2` | `WAVE10V-OWNER-RELEASE-2026-12-27-R2` | 12 | PRIORITY_PART 11, EXTRA_OFFER 1 | 12/12 READY | 12/12 ACTIVE, 0 needs, 0 rejected |

Totaal: **27 aanbiedingen / 21 unieke onderdelen**; **12 FIRST_DE_BUY**, **3 FIRST_AMAZON_LINK**, **11 PRIORITY_PART**, **1 EXTRA_OFFER**. De 25 search-hit-kandidaten kwamen uit 37 gedateerde capturebestanden met 16.060 unieke part|marketplace|asin-rijen (7.992 engine-READY); de 2 queue-kandidaten zijn hierboven verklaard.

Kernlijst nieuwe kooplinks/leveringsdekking:

- **Nieuwe DE-levering (9 onderdelen):** `11071911200` (2 ASIN's), `11073500500`, `11251602005`, `11351459001`, `11410201203`, `42443500407`, `96309511696`, `96400031190` (2 ASIN's), `96400031745` (2 ASIN's).
- **Eerste Amazon-link (4 onderdelen):** `00003500534` (`amazon.nl` + `amazon.de`), `11211201618` (`amazon.de`), `11351459001` (`amazon.de`), `11410201203` (`amazon.de`).
- **Prioriteit/extra correcte aanbiedingen:** `00003503502`, `00003503518`, `11071911201`, `11271201621` (2 ASIN's), `11391201602` (2 ASIN's), `11441404402`, `42231410300`, `42821410300`, `42827900301`, `42827016300`.

Productievergelijking (identieke peilingen via `/api/database-monitor/buyable-parts.json`):

| Metric | Vóór apply 19:28Z | Na apply 19:41Z | Delta |
| --- | ---: | ---: | ---: |
| Unieke koopbare onderdelen | 8.498 | 8.498 | **0** |
| NL-levering | 7.746 | 7.746 | 0 |
| DE-levering | 5.084 | 5.093 | **+9** |
| Beide markten | 4.332 | 4.341 | **+9** |
| ACTIVE-aanbiedingen | 23.943 | 23.970 | **+27** |
| Amazon ACTIVE | 8.259 | 8.286 | **+27** |
| eBay ACTIVE | 15.684 | 15.684 | 0 |
| Amazon overlay | 4.813 | 4.840 | **+27** |
| Registry | 3.579 | 3.579 | 0 |
| Coverage / discrepantie | 45,98% / 0 | 45,98% / 0 | 0 |

Verliescontrole: **0** verloren koopbare onderdelen, **0** verloren leveringsmarkten, **0** verloren marketplaces. De nieuwe DE-aanbiedingen zijn lokaal `amazon.de`; `11351459001` en `11410201203` leveren daardoor ook voor het eerst een Amazon-link op. De onderdeelpagina's van steekproef `11071911200`, `00003500534`, `11410201203`, `96400031745` gaven HTTP 200; `00003500534` toont de nieuwe directe `B0GW78Z7MW`-kooplink. Voor de overige pagina's is de kooplink via de bestaande publicatiepoort en de overlay-meting bevestigd, niet visueel per pagina gecontroleerd.

## 5. QA-schorsingen uit Wave 10U

- **Aantal:** 10 individueel geschorste aanbiedingen over 8 onderdelen (`30030006113`, `11484007100`, `11480302015` ×2, `42820071029` ×2, `40087104301`, `11414004738`, `11301240800`, `11400302009`). Redenen: `WRONG_PRODUCT_TYPE` (8), `PROVEN_INCOMPATIBILITY` (1), `CONFLICTING_LISTING_EVIDENCE` (1).
- **Hercontrole:** de onderbouwing per rij blijft geldig; er zijn geen collectieve of part-level schorsingen toegevoegd en geen bestaande ACTIVE-aanbiedingen verwijderd.
- **Koopbaarheid:** 7 van de 8 onderdelen (9 aanbiedingen) blijven koopbaar via bestaande ACTIVE-aanbiedingen. Alleen `11484007100` (spark plug boot) is hierdoor zero-buy geworden.
- **Vervangend aanbod `11484007100`:** geen geldige vervanger gevonden. Productie-archief en search hits leverden alleen de geschorste bobine `B0CG6QR5HM` of verkeerde bobines (`B0DGL6NLFD`, `B0HR9B7NWM`); de bestaande eBay-checkpoint `output/wave10p/ebay/live_checkpoints/11484007100.json` is `complete: true` met 8/8 queries en `NO_LISTING_FOUND`. De schorsing blijft staan; het onderdeel blijft zero-buy tot een bewezen correcte aanbieding beschikbaar is.

## 6. Nieuwe commerciële acquisitie en werkvoorraad

### 6.1 eBay-zero-buy-run (autonome dagrun en quotum behouden)

- **Werkvoorraad:** 9.982 zero-buy onderdelen; dual-market `NO_BUY_LINK` had 220 zero-buy rijen (waarvan 7 onderhoudsonderdelen); de targetmap met GSC-prioriteit kwam op **523 unieke zero-buy doelen**. **78 complete checkpoints** zijn overgeslagen en niet opnieuw doorzocht; **445 doelen** waren open/nieuw. Hergebruik van bestaande checkpoints gebeurde alleen op OPEN queries; de 15 serial4-doelen waarvan het checkpoint nooit was uitgevoerd zijn vóór de eerste call opnieuw gepland met de volledige 3-query-ladder (formatted, compact, `STIHL compact`) — geen uitgevoerde query is herhaald.
- **Live run:** 97 onderdelen, **530 HTTP-calls** (508 Browse-search + 22 `getItem`), **0 actieve kandidaten**. Uitkomsten per checkpoint: `47 NO_LISTING_FOUND`, `24 REVIEW`, `26 REJECT`. De 24 REVIEW-kandidaten falen de bestaande identiteitsgate (`LISTING_MPN` / `MODEL_COMPATIBILITY_CORROBORATION`); die gate is niet omzeild. Geen run store geschreven en geen eBay-import uitgevoerd omdat er 0 ACCEPT-kandidaten waren.
- **Quotum:** Browse `3.140 → 2.800 → 2.620` remaining (limiet `5.000`, count `2.380`, reset `2026-12-28T08:00Z`, `blocked: false`). Reserve `400`, batchbudget `1.400` en daglimiet `5.000` zijn gerespecteerd. De autonome dagrun van 27-12 (PR #557, 1.394 calls, 105 ACTIVE, 127 eerste DE) bleef ongewijzigd; er is geen dubbele batch gedraaid.
- **Resterend:** **348** open/nieuwe zero-buy doelen voor de volgende dagrun; 97 checkpoints zijn compleet. Bewijs: `output/wave10v/ebay/acquisition_summary.json`, `acquisition*.json`, `targets*.json`, `quota_*.json` en `live_checkpoints/`.

### 6.2 Overige bronnen (zonder nieuwe unieke onderdelen)

| Bron | Resultaat |
| --- | --- |
| Amazon search-hit-archief (37 bestanden) | 16.060 unieke rijen, 7.992 READY; na handmatige producttypecontrole 25 veilige kandidaten geselecteerd; alle 25 op bestaande koopbare onderdelen (21 unieke onderdelen) |
| Amazon product-check-archief / NEEDS-recovery | 58 flips / 52 onderdelen, alle al koopbaar; geen zero-buy flip |
| `de11_alternative_asins.json` | 209 kandidaten → 148 READY, 59 NEEDS, 2 REJECTED; alle 148 READY al koopbaar, 0 zero-buy, 0 eerste DE/NL, 24 al in eerdere release |
| `amazon_de1_candidates.json` | 1.842 rijen → 1.810 ALREADY_ACTIVE, 21 NEEDS_EVIDENCE, 11 REJECTED; 0 nieuwe READY |
| Gevalideerde supersessies (`data/parts_supersessions.json`) | 24 relaties; alle betrokken onderdelen al koopbaar; 0 zero-buy → koopbare koppelingen |
| Officiële STIHL-documentatie / onderhoudsproducten / GSC | gebruikt voor prioritering en producttypecontrole; geen nieuwe bron met listinggebonden bewijs in deze golf |
| NEEDS_EVIDENCE-ledger eBay | 1.286 OPEN items / 723 onderdelen, waarvan 784 items / 469 onderdelen zero-buy; eerdere Phase 138-recovery (371 offers) en de huidige run leverden voor deze restvoorraad geen nieuw bewijs; items blijven OPEN onder de bestaande identiteitsgate |
| Zero-buy archief-NEEDS | `41281400601`, `11480201205`, `11330201200`, `00883421006` gecontroleerd: verkeerd producttype, ontbrekende supersessie of onvoldoende productidentiteit → blijven NEEDS_EVIDENCE |

## 7. Officieel STIHL-affiliateprogramma — voorbereiding

- **Status:** `PENDING_OWNER_PROGRAM_DATA` — goedkeuring, productfeed en trackinglinks zijn nog niet beschikbaar. Er zijn **geen fictieve links**, geen onbevestigde programmatoegang en geen aannames over commissies of voorwaarden vastgelegd.
- **Hergebruikplan:** zodra STIHL het programma beschikbaar stelt, worden de bestaande centrale affiliateonderdelen hergebruikt: het gevalideerde aanbod-/registrymodel (`verified_amazon_registry`, offer-manifests), de buyable-parts overlay, de bestaande koopknop- en trackinglaag en de bestaande publicatiepoort. Er wordt **geen afzonderlijke nieuwe infrastructuur** gebouwd en geen extra engine naast de bestaande architectuur.
- **Open actie:** eigenaar levert de goedgekeurde programmadata (trackinglinks, productfeed, toegestane landen/marktplaatsen) aan; daarna volgt een aparte implementatie- en activatiegolf onder de bestaande affiliatevoorwaarden.

## 8. Beperkingen en open punten

- **Geen groei in unieke koopbare onderdelen:** de archieven, alternatieve ASIN's, supersessies en eBay-zero-buy-run waren voor nieuwe unieke onderdelen uitgeput; de resterende 674 NEEDS_EVIDENCE en 3.346 DISCOVERED vragen listinggebonden bewijs of nieuwe bronnen (Creators API `MISSING_ENV`, amazon.nl/de captcha, kennisbank `ACCESS_UNAVAILABLE`).
- **eBay-opbrengst:** 0/97 actieve kandidaten; vooral REVIEW door ontbrekende MPN-/modelcorroboratie. Niet omzeild zonder beleidswijziging. Resterende 348 open zero-buy doelen staan klaar voor de volgende dagrun binnen hetzelfde quotum.
- **QA:** `11484007100` blijft zero-buy; geen vervangende aanbieding beschikbaar. Overige 9 aanbiedingen over 7 onderdelen blijven individueel geschorst; de betrokken onderdelen blijven via bestaande ACTIVE-aanbiedingen koopbaar.
- **Scope:** geen Codex Review; geen nieuwe dependencies; geen wijziging aan matching-, engine-, queue- of eBay-policy; geen dubbele commerciële batches.

## 9. Afstand tot 50%

Catalogus `18.480` onderdelen → 50%-doel `9.240`. Na afloop `8.498` uniek koopbaar = **45,98%**; zero-buy `9.982`; **restafstand `742` onderdelen**. Deze golf voegde 27 ACTIVE-aanbiedingen, 9 Duitse leveringsdekkingen en 4 eerste Amazon-links toe, maar **0** nieuwe unieke koopbare onderdelen; de afstand tot 50% bleef daarom gelijk. Verdere groei richting 50% vereist nieuwe listinggebonden bronnen of bewijs voor de 674 NEEDS_EVIDENCE-/3.346 DISCOVERED-voorraad en de resterende zero-buy-werkvoorraad.

## 10. Release, CI en bewijs

| Onderdeel | Bewijs |
| --- | --- |
| Read-only queue-inspectie | PR #564 (head `12e958e2`), `GET /intern/amazon-continuous?queue_status=…&queue_limit=…`, CI 10/10 groen (run op `12e958e2`), merge `3b58fddb`; tests `tests/phase113a_amazon_continuous_admin.test.js` 10/10 |
| Releases/analyse/script/test | PR #565, head `2b159a57`, CI 10/10 groen, squash `094359a7b532faaffa2e89e1dfb3f488ddeb4f53`; `tests/wave10v_commercial_gap_acquisition.test.js` 4/4, `npm run test:gate` 7/7 |
| Productie-apply | `output/wave10v/prod/apply_wave10v1_dry.json` (15 READY), `apply_wave10v1_apply.json` (15 ACTIVE), `apply_wave10v2_dry.json` (12 READY), `apply_wave10v2_apply.json` (12 ACTIVE) |
| Peilingen | `output/wave10v/prod/buyable_before.json`, `buyable_after.json`, `intern_before.json`, `intern_after.json`, `queue_ready.json`, `queue_after.json`, `coverage_after.json`, `version_after.json`; `output/wave10v_buyable_probe.json` |
| eBay-werkvoorraad | `scripts/wave10v_zero_buy_ebay_acquisition.mjs`; `output/wave10v/ebay/acquisition_summary.json`, `acquisition.json`, `acquisition_round1.json`, `quota_before.json`, `quota_after.json`, `live_checkpoints/` (97) |
| QA / archief / analyse | `output/wave10v/analysis.json`, `qa_replacement_matrix.json`, `qa_archive_observations.json`, `zero_buy_observations.json`, `zero_buy_incomplete_targets.json`, `archive_needs_recovery.json`, `de11_ready_analysis.json` |
| Rapport / coördinatie | dit rapport + `docs/AGENT_COORDINATION.md` (§6.7, §7.0o, §8, §12) en `docs/RELEASE_MERGE_PROTOCOL.md` (releaselog) in de aansluitende docs-PR |
