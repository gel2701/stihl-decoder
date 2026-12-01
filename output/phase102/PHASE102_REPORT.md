# Fase 102 — nulmeting, selectie en hervatpunt; live run geblokkeerd door het eBay-quotum

**PR:** #PENDING · **Productiecommit:** `c8f4f15dcc4bd35363701195eea34c12af9ac7d7` · **Gemeten:** 2026-12-01T23:41:44.673Z

**Status:** geblokkeerd door het eBay-dagquota. Nulmeting, selectie, checkpoints en tooling zijn af; de live zoekrun wacht op de reset van 2026-12-02T08:00:00.000Z. Er is niets geactiveerd en niets als resultaat geteld. De hercontrole op 2026-12-01T23:41:09.414Z kreeg opnieuw HTTP 429 op 11210846901 (EBAY_NL); geen batch is gestart.

## Kerncijfers

| Metric | Waarde |
| --- | --- |
| Onderdelen met dankzij deze fase een **eerste directe kooplink** | **0** |
| Onderdelen met een **eerste eBay-link** | **0** |
| Waarvan onderdelen die al een Amazon-link hadden | 0 |
| Nieuwe **live eBay-aanbiedingen** | **0** |
| Onderzochte onderdelen deze fase | 0 |
| eBay-parts voor → na | 1.794 → 1.794 |
| eBay-aanbiedingen voor → na | 7.894 → 7.894 |
| Combined parts voor → na | 3.340 → 3.340 |
| Amazon-registry ongewijzigd tijdens deze fase | ja |

## 1. Nulmetingen

Fase 101 en fase 102 hebben elk hun eigen nulmeting; de eerste is ongewijzigd
bewaard en de tweede is apart vastgelegd vóór de eerste live eBay-call.

| Nulmeting | eBay-parts | eBay-aanbiedingen | Amazon-parts | Combined | Moment |
| --- | --- | --- | --- | --- | --- |
| Fase 101 (bewaard) | 1.482 | 6.504 | 1.895 | 3.260 | 2026-12-01T09:49:26.894Z |
| Fase 102 (start) | 1.794 | 7.894 | 1.895 | 3.340 | 2026-12-01T21:44:27.580Z |
| Na fase 102 | 1.794 | 7.894 | 1.895 | 3.340 | 2026-12-01T23:41:44.673Z |

Fase 101 liet 155 GSC-kandidaten zonder kooplink achter; 80 daarvan zijn in die
fase gedekt, **75 bleven open**. Die 75 zijn de meetlat van deze fase.

### GSC-meetperiode en wat er niet gemeten is

- **Nieuwste beschikbare GSC-data:** output/phase81/PHASE81_PRIORITY_MODELS.json + output/phase77d/PHASE77D_LIVE_GSC_ADDENDUM.md
- **Meemperiode:** 2026-10-13..2026-11-09 (definitieve Search Console-data, 28 dagen)
- **Granulariteit:** exacte landingspagina per model (/…/onderdelen/), geen query- of onderdeelnummerniveau
- **Gemeten prioriteitsmodellen:** 9 van 25 (ms_440, ms_170, ms_361, br_600, ms_250, bg_86, ms_461, ms_390, hs_45)
- **Zonder meting (16):** ms_260, fs_55, ts_420, fs_350, fs_85, ms_180, 044, ms_441, ms_310, 046, fs_100, ms_460, ms_230, fs_80, ms_362, ms_661
- **Ontbrekend:** Geen GSC-export op onderdeelnummer- of queryniveau in deze checkout; de rangschikking gebruikt de gemeten vraag van de onderdelenpagina van de modellen waarop een onderdeel past, en de prioriteitsscore voor de 16 modellen zonder meting.

Een vertoning op een modellenpagina is geen verkoopsignaal op
onderdeelnummerniveau; de rangschikking gebruikt de gemeten paginavraag van de
modellen waarop een onderdeel past en de prioriteitsscore waar meting ontbreekt.

## 2. De drie groepen, apart

| Groep | In scope | Afgerond | Onafgerond | Nieuwe aanbiedingen | Beslissingen |
| --- | --- | --- | --- | --- | --- |
| queue_59_resumed | 10 | 0 | 1 | 0 | UNFINISHED: 1 |
| targeted_reattempts | niet gedraaid | — | — | — | — |
| listing_mpn_probe | niet gedraaid | — | — | — | — |
| nieuwe GSC-selectie | 0 | — | — | — | geen ononderzochte onderdelen met vraag en zonder link |

**queue_59 hervat.** De 10 onderdelen die fase 101 openliet (1 met 5 open
zoekopdrachten, 9 nooit gestart) zijn met het bestaande checkpoint hervat; alleen
open query's worden opnieuw gedaan. De hervatpoging van deze fase liep direct op HTTP 429 en heeft geen enkel onderdeel afgerond; het ledger staat klaar om verder te gaan. Voor die 10 ging het aantal onderdelen met een
link van 10 naar 10; 0 kreeg er deze fase een link bij, waarvan 0 voor het eerst een kooplink.

**Gerichte herkansing.** 7 eerder onderzochte onderdelen zijn heropend omdat de gecachte eBay-itemevidence het onderdeelnummer nu als fabrikantcode (MPN) noemt — een bewijsbron die er bij het eerdere onderzoek niet was. 7 van hen hadden nog geen enkele kooplink.

**LISTING_MPN-herkansing.** 12 titel-only kandidaten uit fase 101 zijn onder dezelfde voorwaarden opnieuw bevraagd. Een nummer in de titel alleen blijft onvoldoende: alleen bewezen MPN of modelextra bewijs kan tot ACTIVE leiden.

**Nieuwe GSC-selectie.** 0 onderdelen. Leeg: alle 813 onderdelen op GSC-prioriteitsmodellen zonder kooplink zijn in fase 96–101 al onderzocht. Er is geen ononderzocht deel van deze populatie meer.

## 3. Wat live is: eerste kooplinks

Geen enkel onderdeel kreeg deze fase een eerste directe kooplink.

## 4. Eerste eBay-link waar al een Amazon-link was

Geen onderdeel met een bestaande Amazon-link kreeg deze fase zijn eerste eBay-link.

Totaal nieuwe live eBay-aanbiedingen deze fase: **0** op
0 onderdelen.

## 5. De 75 uit fase 101

| Controle | Uitkomst |
| --- | --- |
| Nog zonder enige kooplink bij de start | 75 |
| Deze fase gedekt | 0 |
| **Nog zonder enige kooplink** | **75** |



## 6. Dekking per GSC-model

| Model | Impressies | Meting | Onderdelen | Gedekt voor | Gedekt na | Nieuwe links | Nog zonder link |
| --- | --- | --- | --- | --- | --- | --- | --- |
| ms_440 | 446 | gemeten | 277 | 237 | 237 | 0 | 40 |
| ms_170 | 201 | gemeten | 248 | 200 | 200 | 0 | 48 |
| bg_86 | 177 | gemeten | 169 | 131 | 131 | 0 | 38 |
| ms_461 | 166 | gemeten | 263 | 215 | 215 | 0 | 48 |
| ms_390 | 125 | gemeten | 213 | 192 | 192 | 0 | 21 |
| br_600 | 113 | gemeten | 239 | 138 | 138 | 0 | 101 |
| ms_361 | 101 | gemeten | 278 | 227 | 227 | 0 | 51 |
| hs_45 | 52 | gemeten | 205 | 155 | 155 | 0 | 50 |
| ms_250 | 39 | gemeten | 276 | 237 | 237 | 0 | 39 |
| 044 | 0 | score | 343 | 291 | 291 | 0 | 52 |
| 046 | 0 | score | 308 | 259 | 259 | 0 | 49 |
| fs_100 | 0 | score | 252 | 205 | 205 | 0 | 47 |
| fs_350 | 0 | score | 262 | 198 | 198 | 0 | 64 |
| fs_55 | 0 | score | 354 | 272 | 272 | 0 | 82 |
| fs_80 | 0 | score | 424 | 356 | 356 | 0 | 68 |
| fs_85 | 0 | score | 389 | 323 | 323 | 0 | 66 |
| ms_180 | 0 | score | 263 | 210 | 210 | 0 | 53 |
| ms_230 | 0 | score | 280 | 242 | 242 | 0 | 38 |
| ms_260 | 0 | score | 279 | 235 | 235 | 0 | 44 |
| ms_310 | 0 | score | 228 | 202 | 202 | 0 | 26 |
| ms_362 | 0 | score | 389 | 270 | 270 | 0 | 119 |
| ms_441 | 0 | score | 310 | 211 | 211 | 0 | 99 |
| ms_460 | 0 | score | 270 | 232 | 232 | 0 | 38 |
| ms_661 | 0 | score | 271 | 201 | 201 | 0 | 70 |
| ts_420 | 0 | score | 257 | 195 | 195 | 0 | 62 |

0 van de 25 prioriteitsmodellen kregen deze fase nieuwe eBay-links.

## 7. Per onderdeel

| Onderdeel | Groep | Beslissing | Ruwe listings | ACTIVE | NEEDS_EVIDENCE |
| --- | --- | --- | --- | --- | --- |
| 11210846901 | hervat | UNFINISHED | 10 | 0 | 6 |

## 8. Checkpoints

| Batch | Afgerond | Onafgerond | Open queries | 429 | Nieuwe aanbiedingen | Beslissingen |
| --- | --- | --- | --- | --- | --- | --- |
| queue_59_resumed | 0 | 1 | 5 | ja | 0 | UNFINISHED: 1 |
| targeted_reattempts | 0 | 0 | 0 | nee | 0 | — |
| listing_mpn_probe | 0 | 0 | 0 | nee | 0 | — |

Het volledige per-onderdeel-spoor staat in `output/phase102/PHASE102_CHECKPOINTS.json`,
de ruwe ledgers in `output/phase102/batches/*_progress.json` en
`output/phase101/batches/queue_59_progress.json`.

## 9. Herstartpunt

Openstaand werk: queue_59_resumed (1 onafgerond, 5 open zoekopdrachten), targeted_reattempts (7 onderdelen, niet gestart), listing_mpn_probe (12 onderdelen, niet gestart).

Na de reset (2026-12-02T08:00:00.000Z) in deze volgorde:

```bash
# 1. queue_59 afmaken (hervat de 5 open queries van 11210846901 en de 9 niet-gestarte onderdelen)
EBAY_ENABLED=true node scripts/phase100_ebay_activation.mjs \
  --input output/phase101/batches/queue_59.json \
  --batch-id queue_59 --out-dir output/phase101 --live

# 2. gerichte herkansing op MPN-evidence
EBAY_ENABLED=true node scripts/phase100_ebay_activation.mjs \
  --input output/phase102/batches/targeted_00.json \
  --batch-id targeted_00 --out-dir output/phase102 --live

# 3. LISTING_MPN-herkansing
EBAY_ENABLED=true node scripts/phase100_ebay_activation.mjs \
  --input output/phase102/batches/listing_mpn_00.json \
  --batch-id listing_mpn_00 --out-dir output/phase102 --live

# 4. opnieuw samenstellen en verifiêren
node scripts/finalize_phase102_ebay.mjs
node scripts/phase102_quota_snapshot.mjs
```

## 10. Blokkades

- **Hercontrole 2026-12-01T23:41:09.414Z.** Eén echte zoekopdracht over het productiepad (`EbayBrowseApiClient.searchItems`, EBAY_NL, onderdeel 11210846901, query `11210846901`) gaf **HTTP 429** met 0 items en zonder rate-limit-headers; eBay's teller stond op remaining 0 van 5.000. Een 429 kost geen quotum. Bewijs: `output/phase102/PHASE102_RESUME_PROBE.json`.
- eBay-quotum: queue_59_resumed stopte op HTTP 429 (2026-12-01T21:43:21.462Z); voortgang en ledger zijn bewaard. eBay's eigen teller (Developer Analytics, 2026-12-01T23:39:33.878Z): `buy.browse` 5.060/5.000 calls, **remaining 0**, venster 24 uur, reset **2026-12-02T08:00:00.000Z**. `buy.browse.item.bulk` (getItems) staat nog op 5.000 van 5.000, maar zoeken kan alleen via `buy.browse`.
- 75 van de oorspronkelijke 75 hebben nog geen kooplink; ze staan klaar voor een volgende fase.
- 1 onderzocht onderdeel heeft kandidaten die op `LISTING_MPN` of model-corroboratie wachten en blijven `NEEDS_EVIDENCE`.
- De GSC-populatie is uitgeput: van de 813 onderdelen op prioriteitsmodellen zonder kooplink is er geen enkel ononderzocht; verdere groei moet uit beter bewijs komen, niet uit meer onderdelen.
- GSC-vraag is voor 16 van de 25 modellen niet gemeten.

## 11. Checks

- Stage A `node scripts/check_affiliate_consistency.mjs` — groen.
- Stage B `node tests/affiliate_quality_gate.test.js` — groen.
- Store-integriteit: geen campagne-, status- of verzendafwijkingen in de nieuwe aanbiedingen; 0 nieuwe aanbiedingen ontbreken in de store.

## 12. Productieverificatie

Uitgevoerd op 2026-12-01T21:54:34.814Z: **3/3** pagina's in orde, live store byte-identiek aan de gemeten store.

| Soort | Onderdeel | HTTP | eBay-links | campid | Marktplaatsen | OK |
| --- | --- | --- | --- | --- | --- | --- |
| EXISTING | 00006421239 | 200 | 12 | ja | ebay.nl, ebay.de | ja |
| EXISTING | 00001958200 | 200 | 14 | ja | ebay.nl, ebay.de | ja |
| EXISTING | 11226495000 | 200 | 9 | ja | ebay.nl, ebay.de | ja |

## 13. Wat deze fase niet doet

- Geen Amazon-wijzigingen; de registry is alleen gelezen (sha256 ongewijzigd: ja).
- Geen versoepeling van Two-Gate, bundel-, tegenstrijdigheids- of verzendregels; ontbrekend bewijs blijft `NEEDS_EVIDENCE`.
- Geen nieuwe onderdelen verzonnen om de batch te vullen: de nieuwe GSC-selectie is leeg en dat staat er als uitkomst, niet als omissie.
