# Wave 8E — Maximum Commercial Scaling & Evidence Recovery

**Status 2026-12-11 02:30 UTC:** offline werk afgerond en getest. De modelgerichte
zoekrun wacht op het dagquotum: **0 van 5.000 Browse-calls resterend**, reset
`2026-12-11T08:00:00.000Z`.

Er is in deze fase **niets versoepeld**: Two-Gate, HistoricalMismatches,
verzendbewijs, marketplace-publicatie en de ACTIVE-store zijn ongewijzigd.

## 1. Uitgangssituatie (productie, gemeten)

| Meting | Waarde |
| :--- | ---: |
| Unieke koopbare onderdelen | **6.706** |
| eBay ACTIVE-aanbiedingen | **11.424** |
| eBay-onderdelen met een aanbieding | **4.958** |
| Amazon ACTIVE-aanbiedingen | **3.446** |
| Eerste kooplinks Wave 8D | 94 |
| Browse-calls Wave 8D | 490 (5,21 per link) |
| NEEDS_EVIDENCE-kandidaten Wave 8D | 299 |

## 2. Persistent bewijsregister (prioriteit 1)

Nieuw: `src/affiliate/NeedsEvidenceLedger.js`.

Iedere REVIEW-uitkomst van de bestaande evaluator wordt nu bewaard, nooit
gepubliceerd. Per kandidaat staan vast:

- canoniek onderdeelnummer, marketplace, listing-ID (ASIN-veld gereserveerd),
- producttitel en modelcompatibiliteit,
- aanwezige en ontbrekende bewijsgegevens,
- exacte blokkeringsreden en reason codes,
- leveringsclassificatie per publiek (NL / DE / onbekend),
- een compacte raw-item-snapshot (prijs, verzendopties, aspecten, affiliate-URL),
- oorspronkelijke bewijsdatum, laatste beoordelingsdatum, zoekbron,
- herstelstatus (`OPEN`, `RECOVERED`, `REJECTED`, `STALE`) en pogingen.

Opslag:

- lokaal/gecommit: `data/affiliate/needs_evidence_candidates.json`,
- productie: `NEEDS_EVIDENCE_LEDGER_PATH`, anders `<persistent>/affiliate/needs_evidence_candidates.json`,
- boot: `reconcileNeedsEvidenceLedgerFromArchive()` in `src/affiliate/EbayStoreBootstrap.js`
  voegt gecommitte kandidaten toe aan de persistente ledger. Het voegt alleen toe,
  overschrijft niets en raakt de offer-store niet aan.

De ledger is uitsluitend bewijs. Een rij kan alleen ACTIVE worden via
`EbayHighVolumeEngine.evaluateOffer()` met `decision: ACCEPT`.

## 3. Herstel van de 299 Wave 8D-kandidaten

**Uitkomst: 0 van 299 terug te halen.** Dat is geen aanname maar een
bestandscontrole:

| Bron | Bewijs | Uitkomst |
| :--- | :--- | :--- |
| `output/wave8d/run_wave8d_01_*.json` | alleen `needs_evidence_seen: 230` | geen kandidaatrijen |
| `output/wave8d/run_wave8d_02_*.json` | alleen `needs_evidence_seen` | geen kandidaatrijen |
| `output/wave8d/run_01.log`, `run_02.log` | alleen het eind-JSON | geen kandidaatrijen |
| `data/affiliate/ebay_evidence_registry.json` | bijgewerkt 2026-12-10T20:12Z, vóór de run | bevat de 299 niet |
| `data/affiliate/ebay_offers.json` | bewaart alleen ACCEPT/ACTIVE | bevat de 299 niet |
| `output/phase101/PHASE101_CHECKPOINTS.json` | 3.600 oudere `needs_evidence_offers` | andere fase, geen Wave 8D-data |

De runner telde REVIEW alleen en gooide de rijen weg. Dat is nu structureel
opgelost: dezelfde runner schrijft elke kandidaat direct weg, inclusief de
snapshot die nodig is om hem zonder nieuwe zoekcall opnieuw te beoordelen.
Verlies van onderzoeksresultaten kan niet meer gebeuren.

## 4. Evidence Recovery-pass

Nieuw: `scripts/wave8e_evidence_recovery.mjs`. Hergebruikt de bestaande engine;
geen tweede matching-engine.

- **Offline (standaard):** leest de ledger, bouwt het item uit de snapshot en
  beoordeelt opnieuw met bestaand bewijs. Nul API-calls.
- **Live (`--live`):** precies één `getItem` per kandidaat die nog listing- of
  verzendbewijs mist, binnen een expliciet budget en de veiligheidsmarge.
- ACCEPT → publiceren via de bestaande streaming store-route, daarna `RECOVERED`.
- REVIEW → blijft `OPEN` in de ledger.
- REJECT alleen bij bewezen onjuiste match (`PART_NUMBER_MISMATCH`,
  `CONFLICTING_MPN`, `CONFLICTING_TITLE_PART_NUMBER`, `PRODUCT_TYPE_CONFLICT`,
  `BUNDLE_OR_KIT`, `HISTORICAL_MISMATCH`, `INCORRECT_MATCH`).

Meting nu: `examined 0`, `activated 0`, `get_item_calls 0` — de ledger is nog
leeg omdat de bron (Wave 8D) niets bewaarde en het quotum geen nieuwe run toestaat.

## 5. MODEL_SWEEP 8E

De bewezen Wave 8D-runner is uitgebreid, niet vervangen:

- 200 resultaten per zoekcall, offsets 200/400/600/800,
- modelgerichte query's, productie-first ontdubbeling vóór elke batch,
- exacte OEM-extractie, permanente dekkingsledger,
- vroegtijdig stoppen bij dalende opbrengst (`--stall-limit`),
- Wave 8E-prioriteit: SR 450, MS 151, HS 46, TS 460, BT 360, MS 150, SR 320,
  HS 56, MM 55, TS 760; daarna GSC-modellen en modellen met de meeste gaten,
- elke REVIEW gaat naar de persistente ledger.

Openstaande dekking voor de tien prioriteitsmodellen: **62 diepe zoekeenheden**
(NL en DE, offset 200–800) en **1.082 model-onderdeelkoppelingen** zonder
kooplink. Totaal over alle modellen: 349 modellen, 22.280 koppelingen.

## 6. Dynamische quotumverdeling

Instelbaar met `--evidence-share` (standaard 0,20) en `--variant-share`
(standaard 0,05). De runner meet per batch wat werkelijk is gebruikt:

| Slice | Aandeel | Doel |
| :--- | ---: | :--- |
| MODEL_SWEEP | 75% | bewezen modelgerichte diepe pagina's |
| Evidence Recovery | 20% | `getItem` voor opgeslagen kandidaten |
| Nieuwe varianten | 5% | nieuwe queryvormen |

De verdeling schuift mee met gemeten opbrengst: pass 2 gaat alleen naar modellen
die in pass 1 kandidaten of links opleverden. Geen quotum om het verbruik.

## 7. Duitse marketplace

- eBay.de blijft een commercieel kanaal; publicatievoorwaarden zijn ongewijzigd.
- De ledger legt per kandidaat vast: `delivery.nl`, `delivery.de`,
  `audiences` en `marketplace_audience`. Onbekend blijft onbekend.
- Een listing die alleen naar Duitsland levert wordt niet voor Nederlandse
  bezoekers gepubliceerd. Alleen een bewezen NL-levering activeert.
- Kandidaten waarvan alleen het NL-leveringsbewijs ontbreekt, gaan met voorrang
  door de live Evidence Recovery-pass (één `getItem` per listing).
- Amazon.de: geen infrastructuurwerk; Creators-referenties ontbreken nog.

## 8. Quotum (gemeten)

| Veld | Waarde |
| :--- | ---: |
| Bron | eBay Developer Analytics API |
| `count` / `limit` | 5.010 / 5.000 |
| `remaining` | **0** |
| `reset` | `2026-12-11T08:00:00.000Z` |
| `buy.browse.item.bulk` | 5.000 resterend (geen zoekresource) |
| Quotum-probe van de runner | `QUOTA_SAFETY_MARGIN_REACHED` |

## 9. Milestones

| Doel | Stand | Nog nodig | Gehaald |
| :--- | ---: | ---: | :--- |
| 7.000 koopbare onderdelen | 6.706 | 294 | nee |
| 12.000 eBay ACTIVE-aanbiedingen | 11.424 | 576 | nee |
| 7.500 koopbare onderdelen | 6.706 | 794 | nee |

De doelen zijn niet gehaald en worden niet gehaald zonder zoekquotum. Er is
geen bewijs voor versoepeld om ze dichterbij te brengen.

## 10. Volgende run (na 08:00Z)

```bash
EBAY_ENABLED=true node scripts/wave8d_model_scaling.mjs \
  --max-calls 4000 --safety-margin 100 --max-enrichments 780 \
  --batch-id wave8e_01 --wave 8E

EBAY_ENABLED=true node scripts/wave8e_evidence_recovery.mjs \
  --live --max-get-items 780 --batch-id wave8e_recovery_01
```

Daarna: `node scripts/wave8d_summarize.mjs --dir output/wave8e` (of de
bestaande samenvatting opnieuw draaien) en de productiemeting via
`/api/database-monitor/buyable-parts.json`.

## 11. Testbewijs

| Check | Uitkomst |
| :--- | :--- |
| `node --check` op alle gewijzigde bestanden | groen |
| `node tests/wave8e_needs_evidence_ledger.test.js` | groen |
| `node tests/phase96_ebay_store_bootstrap.test.js` | groen |
| `npm run test:gate` | groen |
| `git diff --check` | groen |
| Quotum-probe runner | `QUOTA_SAFETY_MARGIN_REACHED` (verwacht) |

## 12. Review-bevindingen (opgelost)

De automatische Codex-review op PR #291 vond drie echte fouten. Alle drie zijn
opgelost en opnieuw getest:

1. `--no-publish` markeerde een ACCEPT als `RECOVERED`, waardoor een latere
   publicatierun hem oversloeg. Nu blijft zo'n kandidaat `OPEN` met
   `ACCEPT_PENDING_PUBLISH`; `RECOVERED` volgt pas na de store-write.
2. De runner gaf na een `getItem`-verrijking het oude summary-object aan de
   ledger. Nu wordt het verrijkte item opgeslagen, dus de betaalde listing-MPN
   blijft offline bruikbaar.
3. Een uitgestelde variant schreef `deferred_variant_budget` in de
   dekkingsledger en werd daarna nooit meer gescand. Nu blijft zo'n eenheid
   afwezig en dus opnieuw inzetbaar.

## 13. Grenzen van deze meting

- Geen nieuwe kooplinks, geen nieuwe ACTIVE-aanbiedingen: het Browse-quotum is
  nul. Elke claim daarover zou onwaar zijn.
- De 299 Wave 8D-kandidaten zijn definitief niet te herstellen; de oorzaak is
  vastgelegd en de opslag is gerepareerd.
- De ledger is leeg tot de eerste run na de reset.
- Amazon is ongewijzigd; Creators-toegang ontbreekt.
