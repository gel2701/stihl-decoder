# Fase 109F — High-Yield Affiliate Expansion

**Status:** batch gebouwd, getest (57/57 groen in de Phase 109-suites) en klaar voor merge.
**Productiemeting:** nog niet uitgevoerd in deze omgeving (geen eBay-credentials, geen `/var/data`). De
meetvelden staan in §8; de getallen hieronder zijn plan- en catalogusgegevens, geen verzonnen opbrengst.

## 1. Uitkomst in één blik

| | Waarde | Bron |
|---|---|---|
| Unieke koopbare onderdelen (productiebaseline) | **6.341** | opgegeven productiebaseline |
| Doel | **7.500** | faseopdracht |
| Nog nodig | **1.159** | 7.500 − 6.341 |
| Resterende 109E-zoekpagina's | **0** | productiebaseline |
| Nieuw geplande zoekpagina's (109F) | **96** (NL 58 / DE 38) | `sweep_plan_109f.json` |
| Nieuwe verkopersroutes (bewezen, nooit gesweept) | **34** (NL 22 / DE 12) | `PHASE109F_SELLER_ROUTES` |
| Nieuwe OEM-prefixroutes | **14** × 2 marktplaatsen | `PHASE109F_OEM_SWEEP_TERMS` |
| GSC-onderdelen zonder directe recherche | **921** (100 per run) | compacte index |
| Amazon-kandidaten activeerbaar zonder nieuw bewijs | **0** van 3.520 | `AmazonCandidateAudit` |
| Nieuwe ACTIVE-links per marktplaats | **na de run** te meten | §8, `run_metrics` |

## 2. Waar de nieuwe routes vandaan komen

De 109E-verkoperszoekpagina's zijn volledig afgehandeld. 109F raadt geen nieuwe verkopers: elke route is
een verkoper die in `ebay_offers.json` al ACTIVE-kooplinks opleverde maar nooit als verkopersroute is
gesweept. De 33 verkopers uit 109B/109D/109E zijn expliciet uitgesloten en de planner plant alleen
pagina's die geen enkel checkpoint bewijst.

| Verkoper (NL) | Bewezen unieke onderdelen | Verkoper (DE) | Bewezen unieke onderdelen |
|---|---|---|---|
| the-garden-machinery-centre | 29 | zenvorparts | 28 |
| instockmotorsports | 28 | garden-hire-spares | 28 |
| devonoshion | 27 | the-garden-machinery-centre | 29 |
| wagners_chainsaw | 26 | simsgardenmachinery | 26 |
| 2strokinsaws | 25 | superstoremall | 24 |
| mari19892010 / land000 | 24 | holzundmehr2000 | 20 |
| outbushman / maxxedpc / whe_hardware / beau1217 | 23 | wonderfulhome | 18 |
| lute1207 / bcservices13 / coolstore98123 | 21 | gerhardb1965 | 16 |
| mingo120 | 20 | gasketgenius | 15 |
| cycleshack_ms / dhs-equipment / quality.parts.specialist | 19 | lawnmowersparesukltd | 17 |
| burnsideparts1996 / 1984rz350 / southeastpartswarehouse / qualitygoodsonline0 | 17 | fzshopde / bestoneline01 | 14 |

De OEM-prefixen komen uit de compacte discovery-index: prefixen met aantoonbare zero-link-diepte die in
109B/109E niet zijn gesweept — `1122`, `1144`, `4128`, `9645`, `1125`, `9022`, `4182`, `4148`, `4228`,
`5910`, `4134`, `4229`, `4144`, `4223`. Een test bewijst dat de verzameling disjunct is van de
109B/109E-prefixen.

## 3. Prioritering op verwachte opbrengst per Browse-call

Elke 109F-route draagt `expected_yield_prior`: bewezen unieke onderdelen ÷ geplande pagina's. De planner
gebruikt die prior tot de route zelf meet, met twee pseudo-calls gewicht. Twee pagina's zonder één nieuwe
kooplink is directe tegenbewijs en zet de route achter elke ongemeten route. Routes zonder prior houden
exact de 109B–109E-score, zodat eerdere plannen niet veranderen. Test 3 dekt beide gevallen.

## 4. Waarom er ~137 getItem-details werden herhaald

`GetItemWasteDiagnosis` classificeert nu **per item** elk `getItem`-moment in zeven klassen:

| Klasse | Betekenis | Browse-call |
|---|---|---|
| `NEW_EVIDENCE` | geen bruikbaar detail bekend | ja, één keer |
| `CACHE_HIT` | vers detail voor deze marktplaats | nee |
| `CACHE_EXPIRED` | detail ouder dan het bewijsvenster | ja, één keer |
| `MARKETPLACE_MISMATCH` | detail bestaat, maar voor een andere marktplaats | **nee** |
| `KNOWN_UNAVAILABLE` | eerdere fout zit nog in het retryvenster | nee |
| `MISSING_ITEM_ID` | kandidaat heeft geen listingreferentie | nee |
| `REPEAT_UNCHANGED` | identiek bewijs én identieke blokkade als de opgeslagen resolutie | nee |

De aantoonbare verspilling die 109F wegneemt:

1. **Marktplaats-mismatch werd elke run opnieuw gekocht.** Een opgeslagen detail van `EBAY_DE` bij een
   `EBAY_NL`-kandidaat gaf iedere run opnieuw één `getItem`, met altijd hetzelfde antwoord. Een vers
   mismatch-detail is nu een bewezen feit: geen call. Pas als het detail verloopt (`CACHE_EXPIRED`) is de
   verversing gegrond. Datzelfde geldt in `evaluateSummaryForMatches`, waar de mismatch niet meer tot een
   `getItem` per summary leidt.
2. **Herhaling zonder nieuwe reden** wordt benoemd (`REPEAT_UNCHANGED`) in plaats van stilzwijgend
   opnieuw gewaardeerd; de alternatieve zoekopdracht blijft binnen het 109E-venster onderdrukt.
3. De per-run telling (`get_item_calls`, `get_item_reused`, `get_item_wasteful_repeats`) maakt zichtbaar
   of de resterende calls nieuwe kandidaten, cachemissers of herhalingen zijn.

De negatieve-evidence-cache uit 109E blijft ongewijzigd: een dode listing wordt nog steeds niet opnieuw
gekocht.

## 5. Herstel van `SHIPPING_NOT_CONFIRMED`

Voor een kandidaat wiens **enige** blokkade NL-levering is, doet 109F één gerichte Browse-zoekopdracht op
het exacte onderdeel met het bestaande `deliveryCountry:NL`-filter. Alleen wanneer **dezelfde `item_id`**
terugkomt én de response bevestigde filterevidentie draagt, wordt het bewijs opgeslagen en de kandidaat
opnieuw door de bestaande poorten gewaardeerd. Niet teruggekomen, expliciet niet-NL, of geen bevestiging:
de kandidaat blijft `NEEDS_EVIDENCE`. De zoekopdracht wordt per kandidaat onthouden (7 dagen), dus een
onveranderde kandidaat wordt niet elke run opnieuw bevraagd. Limiet: `--max-shipping-recoveries` (25).

## 6. Amazon.nl / Amazon.de

`AmazonCandidateAudit` leest de geautoriseerde registry en activeert niets:

| Status | Aantal |
|---|---|
| ACTIVE (NL 1.626 / DE 1.838) | 3.464 |
| VERIFIED maar zonder bevestigde NL-levering | 2 |
| VERIFIED maar geen 1:1 vervanger | 1 |
| RESEARCH_REQUIRED | 19 |
| SUSPENDED | 34 |
| **Activeerbaar zonder nieuw bewijs** | **0** |

De Three-Gate/Two-Gate blijft ongewijzigd: geen enkele van de drie VERIFIED-records heeft bevestigde
NL-levering, dus geen enkele wordt geactiveerd. Alternatieve ASIN's per onderdeel worden gerapporteerd
(`partial_asin_families`), maar leveren zonder eigen Two-Gate-bewijs geen link op.

## 7. Behoud en verificatie

Ongewijzigd: alle bestaande ACTIVE-aanbiedingen (de store wordt alleen aangevuld), Two-Gate,
MPN/GTIN-controles, NL-verzendbewijs, affiliatevoorwaarden, quota- en geheugengrenzen, kill-switches.
Geen nieuwe infrastructuur, geen nieuwe dependency.

| Check | Resultaat |
|---|---|
| `tests/phase109f_expansion.test.js` | **8/8 groen** |
| Alle Phase 109-suites (109, 109A, 109B, 109B.1, 109C, 109D, 109E, 109F) | **57/57 groen** |
| Planvalidatie (`build_109f_plan`) | 96 pagina's, 62 groepen, 0 ongeldig / 0 gaten / 0 overlap / 0 dubbel |
| `git diff --check` | schoon |

Eén bestaande 109E-verwachting is bewust bijgesteld: test 4 controleerde dat een verse
marktplaats-mismatch **precies één** `getItem` kostte. Dat was de verspilling die 109F aantoont en
wegneemt; de test eist nu 0 calls en een blijvend geblokkeerde kandidaat.

## 8. Productieopdrachten

```bash
cd /opt/render/project/src && node scripts/phase109_ebay_expansion.mjs --mode audit_evidence --phase 109f
cd /opt/render/project/src && node scripts/phase109_ebay_expansion.mjs --mode live --phase 109f --max-sweeps 25 --max-calls 500 --max-gsc-parts 100 --max-shipping-recoveries 25 --safety-margin 500 --memory-budget-mb 512 --max-extra-rss-mb 150 --memory-limit-mb 2048 --memory-headroom-mb 256
cd /opt/render/project/src && node scripts/phase109_ebay_expansion.mjs --mode reconcile
```

Hervatten = dezelfde live-opdracht; checkpoint `/var/data/phase109f/batches/phase109f_live_progress.json`.
De GSC-selectie slaat afgehandelde en al koopbare onderdelen over, dus elke run pakt de volgende 100.

**Primaire meetvelden** (uit `phase109f_live_result.json`):

| Gerapporteerd | Veld |
|---|---|
| Nieuwe ACTIVE-links per marktplaats | `run_metrics.new_active_ebay_nl`, `new_active_ebay_de` |
| Nieuwe unieke koopbare onderdelen | `run_metrics.new_first_buy_links`, `combined_buyable_after_run` |
| Herstelde bewijsblokkades | `run_metrics.needs_evidence_activated`, `shipping_recovered` |
| Browse-calls per nieuwe kooplink | `run_metrics.api_calls_per_first_link`, `first_buy_links_per_100_calls` |
| Extra GSC-modeldekking | `run_metrics.gsc_priority_models_with_new_coverage` |
| Afstand tot 7.500 | `7500 − run_metrics.combined_buyable_after_run` |
| Herhaalde getItem-calls | `run_metrics.get_item_calls`, `get_item_reused`, `get_item_wasteful_repeats` |
