# Fase 116 — Amazon Practical Matching Policy Restoration & Activation Recovery

Datum: 2026-12-14
Branch: `freebuff/phase116-practical-matching`
PR: #397 (squash-merge `fdeecec3bd209a71566c0064a436839e717bb935`)
Productie: Render, commit `fdeecec3bd209a71566c0064a436839e717bb935` (`/api/version`, 2026-12-14T22:52Z)

## 1. Oorspronkelijk beleid en de toegevoegde eis

Het oorspronkelijke, door de eigenaar goedgekeurde beleid staat in `reports/phase69_expansion_readiness.md`,
`output/phase87/PHASE87_REPORT.md`, `WAVE10C_EVIDENCE_RECOVERY_REPORT.md`,
`PHASE115_AMAZON_NEW_PRODUCT_ACQUISITION_REPORT.md`, `PHASE115B_AMAZON_ACTIVATION_EXPANSION_REPORT.md`,
`AGENTS.md` en `.agents/skills/stihldecoder-quality-gate/SKILL.md`.

Noodzakelijk voor productveiligheid (ongewijzigd gebleven):

- Two-Gate-verificatie (`TwoGateVerifier`).
- Canonieke onderdeelnummers en fysieke productidentiteit.
- Technische compatibiliteit en `HistoricalMismatches`.
- Correcte OEM/aftermarketclassificatie en GTIN-validatie.
- Markt- en leveringsvoorwaarden, affiliate-autorisatie.
- Kill-switches en bestaande productielimieten (max. 15 per release).

Later toegevoegd als bewijsadministratieve eis (nu verwijderd als universele voorwaarde):

- Wave 10C eiste een onafhankelijke bron met scope `ASIN_PART_RELATION` voor **elke** activering.
  Die eis blokkeerde 184 kandidaten die verder volledig bewezen waren, terwijl de bronledger
  (`data/sources/ghs_stihl_source_ledger.json`, 16.522 records) nul ASIN-vermeldingen bevat.

## 2. Herstelde bewijsroutes

Eén beleidsmodule: `src/affiliate/AmazonMatchingPolicy.js`
(`EVIDENCE_RULES_VERSION = PHASE116-2026-12-14`, `MATCHING_POLICY_VERSION = PHASE116-PRACTICAL-MATCHING`).

- **Route A** `INDEPENDENT_ASIN_VERIFIED` — onafhankelijke bron noemt ASIN, merk/fabrikant, MPN en fysiek producttype.
- **Route B** `AMAZON_LISTING_COMPATIBLE` — gecontroleerde, gedateerde Amazon-vermelding bewijst het ASIN-gebonden
  product: ASIN uit de vermelding, bewaarde productinformatie aan dat ASIN gekoppeld, exact canoniek
  onderdeelnummer (of bewezen equivalent) in de titel, genoemd fysiek producttype, merk/fabrikant geclassificeerd,
  OEM/aftermarket gescheiden, geen tegenstrijdigheden, kit/multipack herkend, waarnemingsdatum vastgelegd,
  markt- en affiliatevoorwaarden gerespecteerd.
- **Route C** `NEEDS_EVIDENCE` — onvoldoende productbewijs; ontbrekend extern ASIN-document blokkeert een
  verder volledig bewezen Route B-kandidaat niet meer.
- **`REJECTED`** — uitsluitend bij bewezen fouten.

Gebruikt door de bestaande keten: `evaluateAmazonCandidate()` (`AmazonContinuousEngine`), `TwoGateVerifier`,
`VerifiedOfferRegistry` en `AmazonOverlayEvidencePolicy`. Geen tweede affiliate-engine.
Bewijsroute, regelversie, `listing_observed_at`, `evidence_provenance` en `delivery_destination_context`
worden per activatie opgeslagen; een ontbrekende datum wordt nooit de datum van vandaag
(`LISTING_EVIDENCE_UNDATED` blokkeert).

## 3. Gecorrigeerde tegenstrijdige regels (10)

| # | Locatie | Correctie |
|---|---|---|
| 1 | `AGENTS.md` richtlijn 4 | ASIN-relatie niet langer universeel vereist; Route A/B expliciet |
| 2 | `AGENTS.md` nieuwe richtlijn 12 | Praktisch matchingbeleid vastgelegd (internationale richtlijn werd 13) |
| 3 | `.agents/skills/stihldecoder-quality-gate/SKILL.md` §5 | Zelfde beleid in de kwaliteitsskill |
| 4 | `docs/amazon-continuous-engine.md` | Sectie Phase 116 met routes en bewijsvelden |
| 5 | `TwoGateVerifier.js` | Gate 2 Route B-pad zonder non-marketplace URL; `LISTING_EVIDENCE_UNDATED`, `LISTING_URL_MISMATCH`, `LISTING_MARKETPLACE_MISMATCH` |
| 6 | `AmazonContinuousEngine.js` | Routeclassificatie, routevelden in `buildContinuousOffer`, activatieguard op route + datum |
| 7 | `AmazonOverlayEvidencePolicy.js` | Overlay-review via dezelfde routeclassificatie |
| 8 | `VerifiedOfferRegistry.js` | Route- en herkomstvelden in het registerrecord |
| 9 | `tests/wave10b_continuous_commercial_growth.test.js` | Verwachtingen op het herstelde beleid |
| 10 | `tests/wave10c_evidence_recovery.test.js` + `tests/phase56b_amazon_exact_match_pilot.test.js` | `ASIN_PART_RELATION` niet meer als enige route; allowlist voor de nieuwe suite |

## 4. Overlay: 29 bestaande aanbiedingen

| Release | Aanbiedingen | ACTIVE behouden | NEEDS_EVIDENCE | REJECTED |
|---|---|---|---|---|
| 113D | 15 | 10 | 5 (`NL_DESTINATION_NOT_EVIDENCED`) | 0 |
| 115A | 15 | 14 | 1 (`BRAND_NOT_VERIFIABLE`) | 0 |
| **Totaal** | **29** (1 dubbel) | **24** | **5** | **0** |

Alle 24 correcte aanbiedingen bleven live; geen aanbieding is uitgeschakeld omdat een externe leverancier
geen ASIN noemt. De 5 onbewezen aanbiedingen houden hun bestaande opschorting (kooplink niet zichtbaar).

## 5. Herberekening van de 184 bijna-kandidaten

Gemeten met `scripts/phase116_practical_matching_measurement.mjs` over 9.023 archiefcombinaties:

| Uitkomst | Aantal |
|---|---|
| Route A `INDEPENDENT_ASIN_VERIFIED` | 0 |
| Route B `AMAZON_LISTING_COMPATIBLE` → `READY_FOR_ACTIVATION` | 275 |
| waarvan heropend uit Wave 10C `PART_ONLY` | **184** |
| `NEEDS_EVIDENCE` | 8.634 |
| `REJECTED` | 114 |

Verdeling READY: 275 × amazon.de, 0 × amazon.nl; 249 unieke onderdelen; 6 zonder eerdere Amazon-link;
20 nieuwe amazon.de-dekking; 1 zonder enige eerdere koopoptie. Prioriteiten: B 3, C2 25, overig zonder
GSC-prioriteit. Topblokkades blijven `BRAND_NOT_VERIFIABLE` (4.911) en `MISSING_BRAND` (1.628) —
dat is ontbrekend bewijs, geen bewezen fout.

## 6. Gecontroleerde productieactivatie

19 releasedocumenten `data/affiliate/amazon_owner_release_116a1..19.json`
(approval `PHASE116-OWNER-RELEASE-2026-12-14-A1`…`A19`, max. 15 kandidaten per release),
geactiveerd via `activate-released` na een volledige dry-run.

| Uitkomst | Aantal |
|---|---|
| Geëvalueerd | 275 |
| Geactiveerd | **99** (0 amazon.nl, 99 amazon.de) |
| `ALREADY_ACTIVE` (productieregister had al een aanbieding) | 170 |
| `NEEDS_EVIDENCE` in productie (`MISSING_DE_OR_NL_DELIVERY_PROOF`) | 6 |
| `REJECTED` | 0 |

De 6 kandidaten met verlopen leveringsbewijs: 00009302247 (B00BD38190), 00006421240 (B07MSGTCFY),
00009302340 (B0784GH8Z8), 40067102126 (B072JGRWM4), 42031410301 (B007TK0FOA), 07813198410 (B007TJKHVM).
Zij blijven kandidaat tot een verse leveringswaarneming bestaat.

Steekproef zichtbare kooplink: `/onderdeelnummer/00009302267/` toont
`https://amazon.de/dp/B08TRLT7FP?tag=srihldecode00-21` (directe productlink, juiste marktplaats-tag).

## 7. Dekking voor en na

| Meting | Voor | Na |
|---|---|---|
| Amazon ACTIVE-aanbiedingen | 3.475 | **3.574** |
| Unieke Amazon-onderdeelnummers | 2.173 | **2.178** |
| amazon.nl / amazon.de | 1.638 / 1.837 | 1.638 / **1.936** |
| Overlay-aanbiedingen | 29 | 128 |
| Overlay `REJECTED` | 0 | 0 |
| Unieke NL-onderdelen met koopoptie (Amazon + eBay) | 7.545 | 7.545 |
| GSC-modellen met koopoptie | 20 / 20 | 20 / 20 |

De gecombineerde NL-dekking blijft 7.545 omdat alle nieuwe aanbiedingen amazon.de zijn; die teller telt
uitsluitend NL-kooplinks. De DE-dekking groeide met 99 aanbiedingen (1.837 → 1.936 bevestigd naar NL).

## 8. Regressietests

- Nieuw: `tests/phase116_amazon_practical_matching.test.js` — 17/17 (Route A, Route B zonder extern
  ASIN-document, echte ASIN-gebonden vermelding vereist, alleen modelnaam onvoldoende, verkeerd
  onderdeelnummer, verkeerd producttype, onbekend merk niet als OEM, kit/multipack, ontbrekende
  bewijsdatum, historische conflicten, onbekende bestemming, behoud ACTIVE, registry/overlay-consistentie,
  coverage, scheduler).
- Gericht: wave10b 13/13, wave10c 8/8, phase113 24/24, phase114 14/14, phase72 9/9, phase59d 6/6,
  phase59e 11/11, phase70 17/17, phase73 5/5, phase69 6/6, phase56b 12/12.
- `npm run test:gate`: 7/7.
- GitHub CI op `5927839`: `node-contract-tests` success, `trust-audit` success, `browser-e2e` success.

## 9. Verplichte meetpunttabel

| Meetpunt | Resultaat |
|---|---|
| Oorspronkelijk beleid teruggevonden | Ja |
| Tegenstrijdige regels gecorrigeerd | 10 |
| Route A werkend | Ja |
| Route B werkend | Ja |
| Bestaande overlay gecontroleerd | 29 |
| Bestaande ACTIVE behouden | 24 |
| Nieuwe READY Route B | 275 |
| Nieuwe READY Route A | 0 |
| Nieuwe ACTIVE Amazon.nl | 0 |
| Nieuwe ACTIVE Amazon.de | 99 |
| Nieuwe unieke Amazon-onderdelen | 5 (2.173 → 2.178) |
| Nieuwe eerste koopmogelijkheden | 0 (de enige kandidaat zonder koopoptie, 00009302247, bleef `NEEDS_EVIDENCE`) |
| NEEDS_EVIDENCE | 8.634 archief + 6 productie + 5 overlay |
| REJECTED | 114 archief + 0 overlay + 0 productie |
| Nieuwe GSC-modeldekking | 0 per model (alle 20 modellen hadden al een koopoptie) |
| Totale Amazon ACTIVE | 3.574 |
| Totale Amazon- en eBay-dekking | 7.545 unieke NL-onderdelen met koopoptie |
| Scheduler operationeel | Ja (laatste cyclus 2026-12-14T22:54:30Z, queue 9.023) |
| CI-status | Groen (3/3 verplichte checks) |
| PR-nummer | #397 |
| Productiecommit | `fdeecec3bd209a71566c0064a436839e717bb935` |

## 10. Wat niet is gedaan

- Geen Amazon-scraping, geen nieuwe betaalde infrastructuur, geen eBay-wijzigingen.
- De automatische activatieschakelaar is niet globaal ingeschakeld; activatie liep via de eigenaarreleases.
- 6 kandidaten wachten op vers leveringsbewijs; 8.634 archiefkandidaten missen merk- of productbewijs.
