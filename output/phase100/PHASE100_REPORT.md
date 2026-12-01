# Fase 100 — meer STIHL-onderdelen met een eerste directe eBay-kooplink

Alleen de eBay-kant is gewijzigd. De Amazon-registry en de Amazon-route zijn niet
aangeraakt; Amazon-dekking is uitsluitend gebruikt om te prioriteren en om de
gecombineerde dekking te meten.

## 1. Dekking voor en na (identieke sleutels)

| Metric | Voor | Na |
|---|---:|---:|
| ACTIVE eBay-aanbiedingen | 5769 | 6504 |
| Unieke onderdelen met een eBay-link | 1258 | 1482 |
| eBay.de / eBay.nl | 2096 / 3673 | 2184 / 4320 |
| Amazon-onderdelen met directe link | 1895 | 1895 |
| **Unieke onderdelen met een directe kooplink (eBay of Amazon)** | 3036 | 3260 |

De nulmeting leest de store zoals die op main staat (commit
`e72f318d02be3174eef4daaeb83147f229bcc7c9`), niet de werkmap: een lopende batch schrijft
al aanbiedingen weg en die mogen niet als "voor" worden geteld. De eindmeting
leest de live store plus de Amazon-registry opnieuw, met dezelfde sleutels
(`parts_ebay`, `parts_amazon`, `parts_combined`).

## 2. Resultaat van deze batch

| Metric | Resultaat |
|---|---:|
| Nieuwe ACTIVE eBay-aanbiedingen | 735 |
| Nieuwe unieke onderdelen met hun **eerste directe eBay-kooplink** | 224 |
| Nieuwe unieke onderdelen met hun **eerste directe kooplink over alle platformen** | 224 |
| Waarvan zonder Amazon-link vóór deze batch | 224 |
| Waarvan met alleen een Amazon-link vóór deze batch | 0 |
| Nieuwe onderdelen op een GSC-prioriteitsmodel | 224 |
| Nieuwe onderdelen dat meerdere GSC-modellen bedient | 21 |
| Afgeronde onderdelen (exacte nummerpass) | 400 |
| Afgeronde onderdelen (aanvullende zoektermen) | 167 |
| Afgeronde unieke onderdelen (noemer van de opbrengstcijfers) | 400 |
| Onafgeronde onderdelen (openstaande zoekopdrachten) | 0 |
| Openstaande zoekopdrachten op die onderdelen | 0 |
| Onderdelen met een volledig beantwoorde pass en nul listings (exacte pass) | 9 |
| Onderdelen met listings die de client allemaal uitfilterde (exacte pass) | 130 |
| Onderdelen dat na beide passes nog geen eBay-link heeft | 176 |
| Geplande zoekopdrachten (afgeronde onderdelen) | 3.402 |
| Succesvol afgeronde zoekopdrachten | 3.402 |
| NEEDS_EVIDENCE-kandidaten | 880 |
| REJECTED-kandidaten | 34 |
| Onderdelen met aangevuld bewijs via getItem | 261 |
| Onderdelen met hergebruikt bewijs | 81 |
| Dubbel getelde geaccepteerde records | 0 |
| Nieuwe onderdelen buiten deze queue | 0 |
| **Eerste kooplinks per 100 afgeronde onderdelen (beide platformen)** | 56 |
| Eerste eBay-kooplinks per 100 afgeronde onderdelen | 56 |
| Geldige matches uit de alternatieve zoektermen (nieuwe onderdelen) | 0 |
| Nieuwe aanbiedingen uit de alternatieve zoektermen | 0 |

Marktplaatsverdeling van de nieuwe aanbiedingen:
**EBAY_NL 647**, **EBAY_DE 88**.
735 van 735 aanbiedingen
hebben `ships_to_nl: true`; statusverdeling:
`SHIPS_TO_NL_CONFIRMED` 735.

### Aansluiting van de batchomvang

De exacte pass dekt precies de queue; de uitkomsten per onderdeel tellen op tot
de batchomvang. De aanvullende pass telt daarom apart en overlapt geen enkel
onderdeel met de exacte pass.

| Uitkomst exacte pass | Onderdelen |
|---|---:|
| Eerste eBay-kooplink (ACCEPT) | 224 |
| Listings gevonden, alle door de client uitgefilterd | 130 |
| Alleen NEEDS_EVIDENCE (titel-only of onbewezen nummer) | 35 |
| Volledig beantwoord, nul listings | 9 |
| Alleen REJECTED (tegenstrijdig nummer) | 2 |
| **Totaal** | **400** |

Assertie: 400 =
400 queueonderdelen +
0 onafgerond
(**true**).
Aanvullende pass: 167 onderdelen,
LISTINGS_FILTERED_OUT 123, NO_LISTING_FOUND 33, REVIEW 11.

## 3. Queue en prioritering

- Queue: 400 onderdelen in batches van 40
  (`queue_40`, `queue_41`, `queue_42`, `queue_43`, `queue_44`, `queue_45`, `queue_46`, `queue_47`, `queue_48`, `queue_49`), direct na `queue_39` van fase 99.
- Alle 400 queueonderdelen hadden
  **geen directe kooplink op eBay én Amazon**; alle
  400 staan op een GSC-prioriteitsmodel
  (19 modellen), waarvan
  29 onderdelen meerdere modellen bedienen.
- Uitgesloten: 1600 onderdelen die fase 96–99 al volledig onderzochten.
  De verworpen 429-run van fase 99 (`output/phase99/invalid_quota`) zit niet in
  die uitsluiting en ook niet in de meting.
- Resterend na deze queue: 924 kandidaten,
  waarvan 155 zonder enige kooplink.

## 4. Aansluiting van de fase 99-tellingen

De fase 99-checkpoints zijn per onderdeel gereconstrueerd voordat deze batch werd
gebouwd, zodat elk eerder resultaat één duidelijke betekenis heeft:

| Uitkomst in fase 99 | Onderdelen |
|---|---:|
| FIRST_EBAY_LINK | 262 |
| RESEARCHED_LISTINGS_NO_ACCEPT | 97 |
| RESEARCHED_REVIEW_ONLY | 34 |
| RESEARCHED_NO_EXACT_LISTING | 4 |
| RESEARCHED_REJECT_ONLY | 3 |

Aansluiting: 400 queueonderdelen =
262 met en
138 zonder eBay-link. Die laatste
splitsen in 4 onderdelen zonder enige listing
en 134 onderdelen met listings zonder ACCEPT; de
alternatieve pass van fase 99 liep over 134 onderdelen en
leverde 0 extra matches. Alle asserties:
**true**.

## 5. Extra dekking per GSC-prioriteitsmodel

| Model | Onderdelen | Gedekt vóór | Gedekt ná | Nieuw | Nog zonder link |
|---|---:|---:|---:|---:|---:|
| ms_441 | 310 | 155 | 211 | +56 | 99 |
| ms_362 | 389 | 193 | 243 | +50 | 146 |
| ms_661 | 271 | 122 | 153 | +31 | 118 |
| hs_45 | 205 | 134 | 155 | +21 | 50 |
| ts_420 | 257 | 178 | 195 | +17 | 62 |
| 044 | 343 | 281 | 291 | +10 | 52 |
| ms_461 | 263 | 205 | 215 | +10 | 48 |
| 046 | 308 | 250 | 259 | +9 | 49 |
| ms_390 | 213 | 184 | 192 | +8 | 21 |
| ms_180 | 263 | 203 | 210 | +7 | 53 |
| ms_310 | 228 | 195 | 202 | +7 | 26 |
| bg_86 | 169 | 127 | 131 | +4 | 38 |
| fs_55 | 354 | 268 | 272 | +4 | 82 |
| ms_260 | 279 | 231 | 235 | +4 | 44 |
| ms_460 | 270 | 228 | 232 | +4 | 38 |
| fs_350 | 262 | 197 | 198 | +1 | 64 |
| fs_80 | 424 | 350 | 351 | +1 | 73 |
| fs_85 | 389 | 322 | 323 | +1 | 66 |

## 6. Onafgeronde zoekopdrachten versus "geen listing"

Elke geplande zoekopdracht wordt per onderdeel en per marktplaats als `DONE` of
`OPEN` in het checkpoint vastgelegd. Een onderdeel is pas afgerond als alle
geplande zoekopdrachten op beide marktplaatsen zijn afgerond; alleen dan kan
`NO_LISTING_FOUND` worden vastgelegd. Een 429, time-out of andere API-fout laat
precies de mislukte zoekopdracht open, bewaart de al gevonden kandidaten en
publiceert de bewezen aanbiedingen. Bij een hervatting worden alleen de `OPEN`
zoekopdrachten opnieuw gedaan.

Onafgeronde onderdelen (0): elke geplande zoekopdracht op beide marktplaatsen is
succesvol afgerond. Er zijn dit keer geen onderdelen met een openstaande
zoekopdracht.

Regressietest: `tests/phase100_ebay_partial_failure.test.js` (eBay.nl volledig
beantwoord en leeg, eBay.de HTTP 429 op de tweede query). Het onderdeel blijft
onafgerond, wordt niet als `NO_LISTING_FOUND` opgeslagen en na hervatten worden
alleen de twee openstaande eBay.de-zoekopdrachten opnieuw gedaan — eBay.nl geen
enkele keer.

## 7. Per nieuw onderdeel (eerste bewezen aanbieding)

| Onderdeel | Modellen (eerste) | eBay item-ID | Marktplaats | Verzending NL | Verzendkosten | Amazon-link vóór | Aanbiedingen |
|---|---|---|---|---|---:|---|---:|
| 00000846900 | ms_661 | 187751044778 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 1 |
| 00000847000 | ms_661 | 187754393047 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 1 |
| 00001410602 | ms_661 | 185794740928 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 4 |
| 00001418600 | ts_420 | 920150066113 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 6 |
| 00001623001 | ms_661 | 256216262077 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 3 |
| 00006642406 | ms_362 | 117493530775 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 5 |
| 00006642413 | ms_661 | 136405261880 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 3 |
| 00006642417 | ms_661 | 186283030526 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 6 |
| 00007917904 | ms_661 | 128172942056 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 7 |
| 00009530811 | ms_661 | 187757217803 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 2 |
| 00009580611 | ms_661 | 333687570080 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 1 |
| 00009581029 | ms_661 | 400711605571 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 4 |
| 00009630902 | ms_362 | 187681842782 | EBAY_DE | SHIPS_TO_NL_CONFIRMED | - | nee | 1 |
| 00009950803 | ms_362 | 227564573493 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 3 |
| 00009950806 | ms_362, ms_661 | 366757035939 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 8 |
| 00009970629 | ms_661 | 124336354329 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 3 |
| 00009975520 | ms_661 | 236987756989 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 3 |
| 00009980401 | bg_86 | 187253397755 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 4 |
| 00009980623 | ms_362 | 276409939454 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 4 |
| 11181419006 | 044, 046 | 186406718133 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 7 |
| 11210213800 | ms_260 | 336394265051 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 1 |
| 11211413200 | ms_260 | 296685656791 | EBAY_DE | SHIPS_TO_NL_CONFIRMED | - | nee | 2 |
| 11219671507 | ms_260 | 206648665681 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 2 |
| 11219671509 | ms_260 | 305776744729 | EBAY_DE | SHIPS_TO_NL_CONFIRMED | - | nee | 1 |
| 11220846502 | ms_661 | 205550676086 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 2 |
| 11221411805 | ms_661 | 373779220616 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 7 |
| 11226472401 | ms_661 | 227278233410 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 5 |
| 11226507702 | ms_661 | 383825427005 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 3 |
| 11226640505 | ms_661 | 236431783114 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 4 |
| 11240209401 | ms_661 | 227257600704 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 5 |
| 11270203006 | ms_310, ms_390 | 326082377831 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 6 |
| 11270209400 | ms_310, ms_390 | 960223645525 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 1 |
| 11270847400 | ms_310, ms_390 | 386847715801 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 1 |
| 11271200605 | ms_310, ms_390 | 233699328518 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 4 |
| 11271237503 | ms_310, ms_390 | 307211254373 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 2 |
| 11273587600 | ms_310, ms_390 | 157402434310 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 3 |
| 11276642410 | ms_310, ms_390 | 186528965315 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 5 |
| 11279671502 | ms_390 | 233852930698 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 5 |
| 11280202612 | ms_461 | 256137845813 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 2 |
| 11280202914 | ms_461 | 273776866452 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 3 |
| 11280801814 | ms_461 | 257553487427 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 4 |
| 11280847802 | ms_461 | 198532313326 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 2 |
| 11281202201 | 044 | 386219518760 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 7 |
| 11281226610 | 044 | 235937728274 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 7 |
| 11281400609 | 046 | 235139045967 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 4 |
| 11281400650 | ms_461 | 278066428796 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 4 |
| 11281412204 | 044, 046 | 147666054626 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 4 |
| 11281413200 | 046, ms_460 | 373099598214 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 7 |
| 11281413203 | ms_461 | 186406727274 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 6 |
| 11281416300 | 046, ms_460 | 385092544368 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 6 |
| 11281416302 | ms_461 | 186227786089 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 3 |
| 11281450804 | 044, 046 | 185821946808 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 2 |
| 11283500850 | ms_460, ms_461 | 234647581025 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 7 |
| 11283505802 | 044, 046 | 385059011420 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 6 |
| 11283505805 | 044 | 237120328302 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 6 |
| 11286640502 | ms_461 | 387894885226 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 6 |
| 11287901754 | 046, ms_460 | 136504353269 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 2 |
| 11287909908 | 044, 046 | 227025629870 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 5 |
| 11289671507 | 044 | 235109730654 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 5 |
| 11289671515 | ms_461 | 256837933858 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 2 |
| 11300302015 | ms_180 | 266354081134 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 4 |
| 11301413200 | ms_180 | 376619987997 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 6 |
| 11301416300 | ms_180 | 178165383694 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 7 |
| 11308932603 | ms_180 | 256467657749 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 4 |
| 11309671505 | ms_180 | 307307298638 | EBAY_DE | SHIPS_TO_NL_CONFIRMED | - | nee | 1 |
| 11309671506 | ms_180 | 305776745828 | EBAY_DE | SHIPS_TO_NL_CONFIRMED | - | nee | 1 |
| 11309671509 | ms_180 | 305776745870 | EBAY_DE | SHIPS_TO_NL_CONFIRMED | - | nee | 1 |
| 11350281001 | ms_661 | 187778453145 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 2 |
| 11380071008 | ms_441 | 375219920348 | EBAY_DE | SHIPS_TO_NL_CONFIRMED | - | nee | 1 |
| 11380071050 | ms_441 | 257646939285 | EBAY_DE | SHIPS_TO_NL_CONFIRMED | - | nee | 2 |
| 11380202605 | ms_441 | 188005675978 | EBAY_DE | SHIPS_TO_NL_CONFIRMED | - | nee | 1 |
| 11380281001 | ms_441 | 204613249270 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 1 |
| 11380281004 | ms_441 | 336394265075 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 1 |
| 11380300406 | ms_441 | 256129339444 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 3 |
| 11380801653 | ms_441 | 396128767683 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 1 |
| 11380801800 | ms_441 | 157001414783 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 1 |
| 11380840903 | ms_441 | 234130491448 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 1 |
| 11380844101 | ms_441 | 166735188369 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 3 |
| 11381200600 | ms_441 | 235139476571 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 6 |
| 11381200625 | ms_441 | 126936066334 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 3 |
| 11381200909 | ms_441 | 187993924012 | EBAY_DE | SHIPS_TO_NL_CONFIRMED | - | nee | 1 |
| 11381208200 | ms_441 | 127376906085 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 2 |
| 11381214100 | ms_441 | 336394263398 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 1 |
| 11381223100 | ms_441 | 137884150105 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 1 |
| 11381229501 | ms_441 | 167512500398 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 2 |
| 11381237500 | ms_441 | 335383841861 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 1 |
| 11381400655 | ms_441 | 267693068528 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 4 |
| 11381401501 | ms_441 | 234768572309 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 5 |
| 11381401600 | ms_441 | 185783646571 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 6 |
| 11381402508 | ms_441 | 385514218317 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 5 |
| 11381408100 | ms_441 | 188560537417 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 1 |
| 11381409303 | ms_441 | 366775460424 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 4 |
| 11381409500 | ms_441 | 186118557909 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 5 |
| 11381413201 | ms_441 | 185921139049 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 2 |
| 11381418600 | ms_441 | 185805795186 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 3 |
| 11381480700 | ms_441 | 225826428174 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 4 |
| 11381605400 | ms_441 | 185505094854 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 3 |
| 11381605500 | ms_441 | 185847447890 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 3 |
| 11381801104 | ms_441 | 386141704016 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 5 |
| 11381821000 | ms_441 | 186749822638 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 2 |
| 11381824501 | ms_441 | 325295777032 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 1 |
| 11383500807 | ms_441 | 385122518625 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 2 |
| 11383502704 | ms_441 | 186406918701 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 5 |
| 11384001202 | ms_441 | 256146544849 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 2 |
| 11384004707 | ms_441 | 256962986664 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 2 |
| 11384043501 | ms_441 | 188249855152 | EBAY_DE | SHIPS_TO_NL_CONFIRMED | - | nee | 1 |
| 11384301001 | ms_441 | 187457347041 | EBAY_DE | SHIPS_TO_NL_CONFIRMED | - | nee | 1 |
| 11384401100 | ms_441 | 335686577385 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 1 |
| 11384420404 | ms_362, ms_661 | 127347396679 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 2 |
| 11384421600 | ms_441 | 157458076763 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 3 |
| 11387901704 | ms_441 | 362397210897 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 5 |
| 11387901707 | ms_441 | 188006014561 | EBAY_DE | SHIPS_TO_NL_CONFIRMED | - | nee | 1 |
| 11387908300 | ms_441 | 157457979485 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 1 |
| 11387908302 | ms_441 | 225739661863 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 5 |
| 11387908303 | ms_441 | 278066428834 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 4 |
| 11387909101 | ms_441 | 185505078863 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 6 |
| 11387910600 | ms_441 | 235431521412 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 5 |
| 11387915100 | ms_441 | 233917045330 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 3 |
| 11387915902 | ms_362, ms_441 | 387974359333 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 6 |
| 11388901200 | ms_441 | 234797745351 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 2 |
| 11389671500 | ms_441 | 307175854093 | EBAY_DE | SHIPS_TO_NL_CONFIRMED | - | nee | 1 |
| 11389671501 | ms_441 | 307175858077 | EBAY_DE | SHIPS_TO_NL_CONFIRMED | - | nee | 1 |
| 11391223900 | ms_661 | 234942472800 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 3 |
| 11400071001 | ms_362 | 296685654442 | EBAY_DE | SHIPS_TO_NL_CONFIRMED | - | nee | 1 |
| 11400071004 | ms_362 | 306839273341 | EBAY_DE | SHIPS_TO_NL_CONFIRMED | - | nee | 1 |
| 11400800905 | ms_362 | 157607768413 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 1 |
| 11400801630 | ms_362 | 275992558298 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 4 |
| 11400801800 | ms_362 | 820158404284 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 5 |
| 11400844100 | ms_362 | 960127292717 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 2 |
| 11400847800 | ms_362 | 128135127898 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 2 |
| 11401200901 | ms_362 | 231129794633 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 7 |
| 11401207100 | ms_362 | 187457347047 | EBAY_DE | SHIPS_TO_NL_CONFIRMED | - | nee | 1 |
| 11401212700 | ms_362 | 187457347006 | EBAY_DE | SHIPS_TO_NL_CONFIRMED | - | nee | 1 |
| 11401218600 | ms_362 | 233651991955 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 2 |
| 11401223200 | ms_362 | 187457347061 | EBAY_DE | SHIPS_TO_NL_CONFIRMED | - | nee | 1 |
| 11401229900 | ms_362 | 267414373465 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 2 |
| 11401237501 | ms_362 | 960103168393 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 1 |
| 11401402500 | ms_362 | 920076228721 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 5 |
| 11401407801 | ms_362 | 317975581930 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 5 |
| 11401411800 | ms_362 | 307163106244 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 4 |
| 11401450803 | ms_362 | 386751707166 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 5 |
| 11401821000 | ms_362 | 227031569217 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 7 |
| 11401821500 | ms_362 | 187773649524 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 5 |
| 11401851900 | ms_362 | 187942560321 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 6 |
| 11401851903 | ms_362 | 186169478182 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 3 |
| 11403502701 | ms_362 | 352796055269 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 5 |
| 11403587706 | ms_362, ms_661 | 185505066763 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 5 |
| 11404001209 | ms_362 | 257868695185 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 4 |
| 11404001210 | ms_362 | 275964227111 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 2 |
| 11404306004 | ms_362 | 188265939314 | EBAY_DE | SHIPS_TO_NL_CONFIRMED | - | nee | 2 |
| 11404421601 | ms_362 | 186121497115 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 6 |
| 11406561500 | ms_362 | 353096256221 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 2 |
| 11407910604 | ms_362 | 115803805366 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 3 |
| 11407912800 | ms_362 | 188116967904 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 3 |
| 11407913100 | ms_362 | 227031863386 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 5 |
| 11407913102 | ms_362 | 227031865164 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 7 |
| 11407922900 | ms_362 | 366742215809 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 4 |
| 11407922903 | ms_362 | 293381242587 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 3 |
| 11407924902 | ms_362 | 257553487659 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 4 |
| 11411820800 | ms_661 | 185784337931 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 3 |
| 11416640502 | ms_362 | 800718748468 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 6 |
| 11416641030 | ms_362 | 276966551517 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 5 |
| 11420071001 | ms_362 | 236552221583 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 5 |
| 11420071002 | ms_362 | 236550735497 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 1 |
| 11420209400 | ms_362 | 278066428502 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 4 |
| 11426561500 | ms_362 | 356388813607 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 5 |
| 11440071801 | ms_661 | 278376721900 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 2 |
| 11441412300 | ms_661 | 186429604647 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 2 |
| 11447913102 | ms_661 | 235316687583 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 4 |
| 11470801701 | ms_661 | 187773617183 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 1 |
| 36210000152 | 044 | 396560783646 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 2 |
| 41340201216 | fs_350 | 306922280229 | EBAY_DE | SHIPS_TO_NL_CONFIRMED | - | nee | 1 |
| 41371801100 | fs_80, fs_85 | 235090616989 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 2 |
| 41400218900 | fs_55 | 306272977740 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 1 |
| 41407901305 | fs_55 | 126355220732 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 1 |
| 41407901307 | fs_55 | 318622910520 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 1 |
| 41409671501 | fs_55 | 188560537121 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 1 |
| 42263500503 | hs_45 | 187522887667 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 3 |
| 42280841100 | hs_45 | 135138981285 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 5 |
| 42280841102 | hs_45 | 137614218532 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 3 |
| 42281200615 | hs_45 | 236344924993 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 2 |
| 42281400600 | hs_45 | 374256081280 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 2 |
| 42281625005 | hs_45 | 158300037941 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 1 |
| 42281625400 | hs_45 | 158300038971 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 1 |
| 42281627900 | hs_45 | 158300036843 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 1 |
| 42281627903 | hs_45 | 117493541017 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 3 |
| 42281801101 | hs_45 | 186033838329 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 7 |
| 42281820800 | hs_45 | 187420663412 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 1 |
| 42281821000 | hs_45 | 267286488928 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 3 |
| 42281829300 | hs_45 | 298451767908 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 5 |
| 42283500410 | hs_45 | 186223487273 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 7 |
| 42284401100 | hs_45 | 155850329553 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 1 |
| 42286400501 | hs_45 | 800637388885 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 3 |
| 42286407505 | hs_45 | 117493455637 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 6 |
| 42286414600 | hs_45 | 257553487916 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 4 |
| 42286414900 | hs_45 | 298451793547 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 7 |
| 42287909200 | hs_45 | 187398368770 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 1 |
| 42287909201 | hs_45 | 187731156572 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 2 |
| 42380200200 | ts_420 | 920002260189 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 1 |
| 42380202909 | ts_420 | 267313194988 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 3 |
| 42380343000 | ts_420 | 185801109128 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 3 |
| 42380801609 | ts_420 | 117368788464 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 3 |
| 42383500854 | ts_420 | 128162333595 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 3 |
| 42384001201 | ts_420 | 377013721335 | EBAY_DE | SHIPS_TO_NL_CONFIRMED | - | nee | 1 |
| 42384001202 | ts_420 | 117530128452 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 4 |
| 42384004000 | ts_420 | 177442850287 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 1 |
| 42384401101 | ts_420 | 227631045564 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 4 |
| 42386705200 | ts_420 | 166550268649 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 2 |
| 42387008109 | ts_420 | 389716375273 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 7 |
| 42387010202 | ts_420 | 273753019776 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 1 |
| 42387088200 | ts_420 | 820390594303 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 8 |
| 42389671501 | ts_420 | 187390356772 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 3 |
| 42411409300 | bg_86 | 136475724525 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 4 |
| 42417010700 | bg_86 | 336902605366 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 5 |
| 42417910802 | bg_86 | 327454146908 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 2 |
| 90223460955 | ms_441 | 168584637005 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 2 |
| 93714701058 | ms_362 | 335691644251 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 1 |
| 94900007900 | ts_420 | 301797530666 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 5 |
| 95030030355 | ms_441 | 187681277130 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 5 |
| 95030030361 | ts_420 | 186975962334 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 2 |
| 95120033062 | ms_441 | 267833816528 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 3 |
| 95129332382 | ms_661 | 384744402017 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 6 |
| 96400031561 | ms_661 | 386719539420 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 3 |
| 96400031851 | ms_661 | 383614184734 | EBAY_NL | SHIPS_TO_NL_CONFIRMED | - | nee | 4 |

De volledige lijst met alle 735 aanbiedingen staat in
`output/phase100/PHASE100_EBAY_ACTIVATION.json` onder `accepted_offers`.

## 8. Resterende blokkades

NEEDS_EVIDENCE (880 kandidaten op
185 onderdelen):

| Eerste ontbrekende bewijsstuk | Kandidaten |
|---|---:|
| `LISTING_MPN` | 880 |

REJECTED (34 kandidaten op
26 onderdelen):

| Reden | Kandidaten |
|---|---:|
| `CONFLICTING_MPN` | 34 |

## 9. Batchbereik en checkpoint

| Batch | Verwerkt | Compleet | 429-stop | Open zoekopdrachten | Laatste checkpoint |
|---|---:|---|---|---:|---|
| `queue_40` | 40 | ja | nee | 0 | 2026-12-01T00:52:08.025Z |
| `queue_41` | 40 | ja | nee | 0 | 2026-12-01T00:57:55.056Z |
| `queue_42` | 40 | ja | nee | 0 | 2026-12-01T01:03:09.802Z |
| `queue_43` | 40 | ja | nee | 0 | 2026-12-01T01:07:44.211Z |
| `queue_44` | 40 | ja | nee | 0 | 2026-12-01T01:12:27.016Z |
| `queue_45` | 40 | ja | nee | 0 | 2026-12-01T01:17:17.787Z |
| `queue_46` | 40 | ja | nee | 0 | 2026-12-01T01:22:38.908Z |
| `queue_47` | 40 | ja | nee | 0 | 2026-12-01T01:28:16.019Z |
| `queue_48` | 40 | ja | nee | 0 | 2026-12-01T01:33:22.922Z |
| `queue_49` | 40 | ja | nee | 0 | 2026-12-01T01:38:04.426Z |
| `retry_00` | 40 | ja | nee | 0 | 2026-12-01T01:42:22.142Z |
| `retry_01` | 40 | ja | nee | 0 | 2026-12-01T01:46:27.357Z |
| `retry_02` | 40 | ja | nee | 0 | 2026-12-01T01:50:32.818Z |
| `retry_03` | 40 | ja | nee | 0 | 2026-12-01T01:54:39.082Z |
| `retry_04` | 7 | ja | nee | 0 | 2026-12-01T01:55:21.839Z |

De alternatieve zoektermen (model + onderdeeltype, elk met het exacte
onderdeelnummer erin) zijn in een tweede pass gedraaid over de
167 onderdelen die de exacte nummerpass zonder ACCEPT afrondden
maar wel listings opleverden. Die pass leverde
0 extra onderdelen en
0 extra aanbiedingen op.

## 10. Publicatie en verificatie

- PR: #199
- Geverifieerde productiecommit: `bcc3cd3b1744fbf7f350131f7ac63d5d8cc561c8`
- Store geschreven via de bestaande `EbayStoreBootstrap` + `saveEbayOfferStore`;
  bestaande ACTIVE-aanbiedingen zijn niet verwijderd of gewijzigd.
- Campagne: archief en `EBAY_EPN_CAMPAIGN_ID` geven beide
  `5339245312`; 735 van
  735 nieuwe aanbiedingen dragen die campagne in de affiliate-URL.
  Technische campagnevalidatie is daarmee aangetoond; een registratie in het
  EPN-dashboard is niet bevestigd (geen inloggegevens beschikbaar).

### Productiecontrole na de deploy

Gedeployed commit `bcc3cd3b1744fbf7f350131f7ac63d5d8cc561c8`
(2026-12-01T02:17:23.842Z); steekproef via
`scripts/verify_phase100_production.mjs`: **15/15**
pagina's tonen het verwachte eBay item-ID met `campid=5339245312`.

| Onderdeel | Soort | eBay-links | Campagne | Verwacht item aanwezig |
|---|---|---|---:|---|---|
| 00000846900 | NEW | 1 | ja | ja |
| 00009980623 | NEW | 3 | ja | ja |
| 11276642410 | NEW | 5 | ja | ja |
| 11283505805 | NEW | 5 | ja | ja |
| 11380281004 | NEW | 1 | ja | ja |
| 11381408100 | NEW | 1 | ja | ja |
| 11384420404 | NEW | 1 | ja | ja |
| 11400801630 | NEW | 3 | ja | ja |
| 11401851903 | NEW | 3 | ja | ja |
| 11420071001 | NEW | 4 | ja | ja |
| 42281200615 | NEW | 2 | ja | ja |
| 42380200200 | NEW | 1 | ja | ja |
| 00001201653 | EXISTING | 8 | ja | ja |
| 00001205111 | EXISTING | 4 | ja | ja |
| 00001240800 | EXISTING | 7 | ja | ja |

## 11. Artefacten

| Bestand | Inhoud |
|---|---|
| `output/phase100/PHASE100_BASELINE.json` | nulmeting met de deelverzamelingen per platform |
| `output/phase100/PHASE100_PHASE99_RECONCILIATION.json` | per onderdeel wat de fase 99-uitkomst betekent, met asserties |
| `output/phase100/queue.json` | de volgende 400 prioriteitsonderdelen |
| `output/phase100/batches/queue_XX.json` | batches van 40 onderdelen |
| `output/phase100/batches/queue_XX_progress.json` | hervatbaar checkpoint inclusief de zoekledger per onderdeel en marktplaats |
| `output/phase100/batches/retry_XX.json` | onderdelen voor de alternatieve zoekpass |
| `output/phase100/PHASE100_EBAY_ACTIVATION.json` | alle nieuwe aanbiedingen, blokkades en modeldekking |
