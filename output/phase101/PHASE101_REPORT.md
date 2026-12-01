# Fase 101 — de resterende GSC-prioriteitsonderdelen zonder kooplink

**PR:** #201 · **Productiecommit:** `2358575fd24dd33e385049d2afcedb5824600319` · **Gemeten:** 2026-12-01T09:49:26.894Z

## Kerncijfers

| Metric | Waarde |
| --- | --- |
| Onderdelen met dankzij deze batch een **eerste directe kooplink** | **80** |
| Onderdelen met een **eerste eBay-link** | **312** |
| Nieuwe **live eBay-aanbiedingen** | **1.390** |
| Onderzochte onderdelen (queue + hercontrole) | 520 |
| Eerste kooplinks per 100 afgeronde onderdelen | 15.38 |
| eBay-parts voor → na | 1.482 → 1.794 |
| eBay-aanbiedingen voor → na | 6.504 → 7.894 |
| Combined parts voor → na | 3.260 → 3.340 |

De 232 onderdelen die al een Amazon-link hadden kregen een eBay-link erbij; de
80 eerste kooplinks zijn onderdelen die in geen van beide platformen een
directe link hadden. Omdat de Amazon-registry tijdens deze fase niet is gewijzigd
(`byte-identiek aan main`), is er geen gelijktijdige
Amazon-activatie die aan deze batch zou kunnen worden toegeschreven.

## 1. De 155 gerapporteerde kandidaten

Fase 100 liet 155 GSC-kandidaten zonder enige kooplink achter. Die lijst is niet
opnieuw geteld maar opnieuw opgebouwd uit dezelfde inputs (baseline-dekking,
checkpoints 96–99, katalogus, GSC-modellen) en klopt op de set:

| Controle | Uitkomst |
| --- | --- |
| Gerapporteerd door fase 100 | 155 |
| Opnieuw opgebouwd uit dezelfde inputs | 155 |
| Nog zonder enige kooplink bij de start van fase 101 | 155 |
| In deze batch opgenomen | 155 |
| Na deze batch gedekt | 80 |
| Na deze batch nog zonder enige link | 75 |

Alle 155 stonden dus echt nog open; er is niets stilzwijgend als "gedekt"
geteld. De 155 staan vooraan in de queue, geordend op GSC-vraag (impressies,
dan prioriteitsscore, dan clicks) en bij gelijke vraag op het aantal bediende
prioriteitsmodellen.

## 2. Opbouw van de batch van 400

| Deel | Aantal |
| --- | --- |
| Openstaande 155 zonder enige kooplink | 155 |
| Aanvulling: onderdelen met alleen een Amazon-link | 245 |
| **Totaal unieke onderdelen** | **400** |
| GSC-modellen bediend | undefined |
| Onderdelen met meerdere prioriteitsmodellen | undefined |

De aanvulling is alleen gedaan omdat de nieuwste GSC-data (fase 81, 25 modellen)
concrete vraag laat zien naar deze nog niet van een eBay-link voorziene
onderdelen. Ze staan achter de 155, op volgorde van aantoonbare zoekvraag.

## 3. Uitvoering en ledger

| Metric | Waarde |
| --- | --- |
| Queue-onderdelen volledig onderzocht | 390 / 400 |
| Onderdeel onafgerond door 429 | 1 |
| Onderdelen nooit gestart | 9 |
| Geplande zoekopdrachten (afgeronde onderdelen) | 2.860 |
| Afgeronde zoekopdrachten | 2.860 |
| Open zoekopdrachten in het checkpoint | 5 |
| Partitie telt op tot de batchomvang | ja |

`NO_LISTING_FOUND` is alleen vastgelegd voor onderdelen waarvan het volledige
zoekplan op beide marktplaatsen is afgerond: 1 in de
exacte pass, 41 in de hercontrole. Een 429 heeft nergens
"geen listing" opgeleverd.

## 4. Dekking per GSC-model

| Model | Impressies | Onderdelen | Gedekt voor | Gedekt na | Nieuw | Nog zonder link |
| --- | --- | --- | --- | --- | --- | --- |
| ms_440 | 446 | 277 | 237 | 237 | 107 | 40 |
| ms_170 | 201 | 248 | 200 | 200 | 100 | 48 |
| bg_86 | 177 | 169 | 131 | 131 | 48 | 38 |
| ms_461 | 166 | 263 | 215 | 215 | 78 | 48 |
| ms_390 | 125 | 213 | 192 | 192 | 40 | 21 |
| br_600 | 113 | 239 | 138 | 138 | 9 | 101 |
| ms_361 | 101 | 278 | 227 | 227 | 57 | 51 |
| hs_45 | 52 | 205 | 155 | 155 | 17 | 50 |
| ms_250 | 39 | 276 | 237 | 237 | 58 | 39 |
| 044 | 0 | 343 | 291 | 291 | 108 | 52 |
| 046 | 0 | 308 | 259 | 259 | 88 | 49 |
| fs_100 | 0 | 252 | 205 | 205 | 7 | 47 |
| fs_350 | 0 | 262 | 198 | 198 | 8 | 64 |
| fs_55 | 0 | 354 | 272 | 272 | 19 | 82 |
| fs_80 | 0 | 424 | 351 | 356 | 19 | 68 |
| fs_85 | 0 | 389 | 323 | 323 | 14 | 66 |
| ms_180 | 0 | 263 | 210 | 210 | 92 | 53 |
| ms_230 | 0 | 280 | 242 | 242 | 59 | 38 |
| ms_260 | 0 | 279 | 235 | 235 | 45 | 44 |
| ms_310 | 0 | 228 | 202 | 202 | 45 | 26 |
| ms_362 | 0 | 389 | 243 | 270 | 75 | 119 |
| ms_441 | 0 | 310 | 211 | 211 | 47 | 99 |
| ms_460 | 0 | 270 | 232 | 232 | 84 | 38 |
| ms_661 | 0 | 271 | 153 | 201 | 80 | 70 |
| ts_420 | 0 | 257 | 195 | 195 | 11 | 62 |

Alle 25 prioriteitsmodellen kregen minstens één nieuwe eBay-link.

## 5. De 130 uitgefilterde onderdelen uit fase 100

Fase 100 had 130 onderdelen waarvan de client elke gevonden listing afkeurde
vóór `evaluateOffer()`, zonder de reden te bewaren. Ze zijn opnieuw doorzocht met
hetzelfde plan (ingekort tot de twee exacte nummerqueries per marktplaats) en met
vastlegging van de filterredenen.

| Metric | Waarde |
| --- | --- |
| Onderzochte onderdelen | 130 |
| Onderdelen met listings | 89 |
| Ruwe listings gezien | 501 |
| Door de client doorgelaten naar de engine | 0 |
| Door de client afgewezen | 501 |
| Extra kooplinks | 0 |
| Extra aanbiedingen | 0 |

| Filterreden | Aantal | Aandeel |
| --- | --- | --- |
| PART_NUMBER_MISMATCH | 456 | 91.0% |
| BUNDLE_OR_KIT | 34 | 6.8% |
| CONFLICTING_TITLE_PART_NUMBER | 11 | 2.2% |

**Grootste categorie gecontroleerd.** `PART_NUMBER_MISMATCH` betekent dat de
titel geen enkel 11-cijferig onderdeelnummer bevat. De steekproef hieronder laat
zien wat eBay bij een STIHL-nummer teruggeeft: motorfiets- en automateriaal dat
alleen op tokens als "set" of "OEM" lijkt te matchen. Er valt daar niets te
bewijzen, dus de afwijzing is correct en er is geen geldige kandidaat verloren.

| Onderdeel | Marktplaats | Titel | Reden | Nummers in titel |
| --- | --- | --- | --- | --- |
| 00009374048 | EBAY_NL | fit Piston Rings set STD Isuzu DA120 DA220 1-12181-036-0 1-12181-087-0 | PART_NUMBER_MISMATCH | — |
| 00009374048 | EBAY_NL | fit Piston Rings set STD Isuzu DA120 DA220 1-12181-036-0 1-12181-087-0 | PART_NUMBER_MISMATCH | — |
| 11280071015 | EBAY_NL | HELLA ZÜNDSPULE passend für FORD ESCORT FIESTA 4+5 FOCUS 2 MONDEO 2+3  | PART_NUMBER_MISMATCH | — |
| 11280071015 | EBAY_NL | OPTIMAL Bremsscheiben Set + Beläge für 4F5 4F2 C6 A6 AUDI A8 Avant D3  | PART_NUMBER_MISMATCH | — |
| 11280848304 | EBAY_DE | türschloss v.l. NISSAN JUKE 1.5 DCI 2010-2015 2014 112838 | PART_NUMBER_MISMATCH | — |
| 11281226804 | EBAY_DE | Neue BMW Tr√§ger 11281407754 OEM | CONFLICTING_TITLE_PART_NUMBER | 11281407754 |
| 11281226804 | EBAY_DE | Neu Original BMW Schutzkappe einstellen 11281727159 | CONFLICTING_TITLE_PART_NUMBER | 11281727159 |
| 11281481200 | EBAY_NL | Dayco L422 Accessory Drive Belt | PART_NUMBER_MISMATCH | — |

De overige twee categorieën zijn bestaand beleid en blijven ongewijzigd:
multipacks/sets (`BUNDLE_OR_KIT`) en titels met het juiste én een tegenstrijdig
nummer (`CONFLICTING_TITLE_PART_NUMBER`) blijven fail-closed. Omdat de oorzaak
geen reproduceerbare clientfout is, is er geen matchregel versoepeld; de
diagnostiek is wel blijvend vastgelegd (opt-in, standaard uit).

## 6. Checkpoints

| Batch | Verwerkt | Compleet | 429 | Nieuwe aanbiedingen | Beslissingen |
| --- | --- | --- | --- | --- | --- |
| queue_50 | 40/40 | ja | nee | 43 | LISTINGS_FILTERED_OUT: 20, ACCEPT: 16, REVIEW: 4 |
| queue_51 | 40/40 | ja | nee | 52 | ACCEPT: 19, LISTINGS_FILTERED_OUT: 18, REVIEW: 3 |
| queue_52 | 40/40 | ja | nee | 66 | ACCEPT: 23, LISTINGS_FILTERED_OUT: 13, REVIEW: 3, REJECT: 1 |
| queue_53 | 40/40 | ja | nee | 115 | LISTINGS_FILTERED_OUT: 9, ACCEPT: 27, NO_LISTING_FOUND: 1, REVIEW: 3 |
| queue_54 | 40/40 | ja | nee | 196 | ACCEPT: 40 |
| queue_55 | 40/40 | ja | nee | 220 | ACCEPT: 40 |
| queue_56 | 40/40 | ja | nee | 199 | ACCEPT: 40 |
| queue_57 | 40/40 | ja | nee | 183 | ACCEPT: 39, REVIEW: 1 |
| queue_58 | 40/40 | ja | nee | 179 | ACCEPT: 40 |
| queue_59 | 30/40 | nee | ja | 137 | ACCEPT: 28, REVIEW: 2, UNFINISHED: 2 |
| recheck_00 | 40/40 | ja | nee | 0 | LISTINGS_FILTERED_OUT: 28, NO_LISTING_FOUND: 12 |
| recheck_01 | 40/40 | ja | nee | 0 | LISTINGS_FILTERED_OUT: 25, NO_LISTING_FOUND: 15 |
| recheck_02 | 40/40 | ja | nee | 0 | NO_LISTING_FOUND: 10, LISTINGS_FILTERED_OUT: 30 |
| recheck_03 | 10/10 | ja | nee | 0 | LISTINGS_FILTERED_OUT: 6, NO_LISTING_FOUND: 4 |

Het volledige per-batch checkpoint staat in `output/phase101/PHASE101_CHECKPOINTS.json`
en `output/phase101/batches/*_checkpoint.json`; de ruwe ledger van de gestopte
batch staat in `output/phase101/batches/queue_59_progress.json`.

## 7. Herstartpunt

```bash
EBAY_ENABLED=true node scripts/phase100_ebay_activation.mjs \
  --input output/phase101/batches/queue_59.json \
  --batch-id queue_59 --out-dir output/phase101 --live
```

Het checkpoint hervat alleen de 5 open zoekopdrachten van
`11210846901` en begint daarna bij
`00001404407`; de 9 niet-gestarte onderdelen volgen.

## 8. Blokkades

- eBay-dagquota: na 2.860 zoekopdrachten stopte `queue_59` met HTTP 429. 1 onderdeel houdt 5 open zoekopdrachten, 9 onderdelen zijn nooit gestart.
- 75 van de oorspronkelijke 155 kandidaten hebben na deze batch nog steeds geen enkele directe kooplink; ze staan klaar voor de volgende fase.
- 290 onderdelen hebben kandidaten die alleen op `LISTING_MPN` wachten (titel-only bewijs); die blijven `NEEDS_EVIDENCE` tot een listing-MPN of model-corroboratie is gevonden.
- De 130 uitgefilterde onderdelen leverden geen nieuwe link op: 456 van de 501 listings noemen het onderdeelnummer helemaal niet (Mercedes-/Audi-treffers), 34 zijn multipacks/sets en 11 noemen een tegenstrijdig nummer.
- GSC-vraag is alleen gemeten voor 9 van de 25 prioriteitsmodellen; voor de overige 16 modellen is de volgorde gebaseerd op de GSC-prioriteitsscore en het aantal bediende modellen, niet op gemeten impressies.

## 9. Checks

- Stage A `node scripts/check_affiliate_consistency.mjs` — groen.
- Stage B `node tests/affiliate_quality_gate.test.js` — 7/7.
- `phase76a_ebay_browse`, `phase76a_ebay_provider`, `phase85_ebay_store_merge`,
  `phase96_*`, `phase97_*`, `phase100_ebay_partial_failure` — groen.
- Nieuw: `tests/phase101_filter_diagnostics.test.js` (6 tests) — diagnostiek is
  opt-in, het standaardshape blijft gelijk, een titel-only listing met het exacte
  nummer bereikt nog steeds de engine, een hervatting koopt geen antwoord
  opnieuw, en een ledger van vóór deze fase hervat zonder crash.
- Store-integriteit: 0 bestaande records verwijderd, 0 gewijzigd; alle
  1.390 nieuwe aanbiedingen `ACTIVE`, `SHIPS_TO_NL_CONFIRMED` en met
  campagne `5339245312` in record én URL.

## 10. Productieverificatie

Uitgevoerd op 2026-12-01T10:11:15.628Z: **15/15** pagina's
in orde, live store byte-identiek aan de gemeten store.

| Soort | Onderdeel | HTTP | eBay-links | campid | Marktplaatsen | OK |
| --- | --- | --- | --- | --- | --- | --- |
| NEW | 00001903402 | 200 | 3 | ja | ebay.nl | ja |
| NEW | 07473136810 | 200 | 2 | ja | ebay.nl | ja |
| NEW | 11227917301 | 200 | 6 | ja | ebay.nl | ja |
| NEW | 11247925505 | 200 | 5 | ja | ebay.nl | ja |
| NEW | 11281412203 | 200 | 6 | ja | ebay.nl | ja |
| NEW | 11300074100 | 200 | 2 | ja | ebay.nl, ebay.de | ja |
| NEW | 11303500412 | 200 | 7 | ja | ebay.nl | ja |
| NEW | 11400800902 | 200 | 3 | ja | ebay.nl, ebay.de | ja |
| NEW | 11440807500 | 200 | 1 | ja | ebay.nl | ja |
| NEW | 11447908301 | 200 | 4 | ja | ebay.nl | ja |
| NEW | 42410071700 | 200 | 3 | ja | ebay.de | ja |
| NEW | 90363411050 | 200 | 7 | ja | ebay.nl | ja |
| EXISTING | 00001201653 | 200 | 8 | ja | ebay.nl, ebay.de | ja |
| EXISTING | 00001205111 | 200 | 4 | ja | ebay.de, ebay.nl | ja |
| EXISTING | 00001240800 | 200 | 7 | ja | ebay.de, ebay.nl | ja |

## 11. Wat deze fase niet doet

- Geen Amazon-wijzigingen; de registry is alleen gelezen.
- Geen versoepeling van Two-Gate, bundel-, tegenstrijdigheids- of
  verzendregels: kandidaten met ontbrekend bewijs blijven `NEEDS_EVIDENCE`.
- De 9 niet-gestarte onderdelen en het ene onderdeel met open queries zijn geen
  resultaat maar openstaand werk; ze staan in het checkpoint en niet in de
  dekkingscijfers.
