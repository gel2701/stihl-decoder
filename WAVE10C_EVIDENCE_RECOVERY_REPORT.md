# Wave 10C — Active Evidence Recovery & Amazon Commercial Acceleration

**Datum:** 2026-12-14
**Uitgangscommit (`main` en productie bij aanvang):** `e2902d9` (Wave 10B-rapport, PR #391)
**Productie:** <https://www.stihldecoder.nl> · Render-service `stihl-decoder`
**Branch:** `freebuff/3bf727302c64121fb383f69f`
**Bewijsregels:** `WAVE10C-2026-12-14` (`EVIDENCE_RULES_VERSION`)

---

## 1. Samenvatting

Wave 10C stopt met analyseren en verandert de bewijsregels zelf. Vier wijzigingen zijn
doorgevoerd, getest en gemeten:

1. **Bewijsverrijking is ingebouwd, niet gerapporteerd.** De import leest nu drie velden die
   eerder bleven liggen: een merkvermelding in de producttitel, een gevalideerde GTIN in de
   vastgelegde paginatekst, en een tweede archiefcontrole van dezelfde ASIN die wél de
   leverbestemming vastlegt. Resultaat: **449 merkvermeldingen** en **68 aftermarket-merken**
   toegevoegd, **234 gevalideerde GTIN's** toegevoegd, en **10 van de 15** overlay-aanbiedingen
   kregen alsnog een vastgelegde Nederlandse bestemming uit een tweede archiefcontrole.
2. **Onterechte REJECTED-statussen zijn hersteld.** Een ontbrekend onderdeelnummer in de titel is
   geen bewijs van een verkeerde match. **672 kandidaten** gaan terug naar NEEDS_EVIDENCE; alleen
   een **ander** onderdeelnummer in de titel is een bewezen mismatch (**60**) en een complete
   machine blijft afgewezen (**54**). REJECTED daalt van **786** naar **114**.
3. **De bewijsarchitectuur is dichtgezet.** Een ontbrekende of onbekende
   `independent_evidence_scope` faalt nu dicht, een ontbrekende bewijsdatum valt niet meer terug
   op vandaag, en elke activatie draagt de versie van de bewijsregels. Een aanbieding met een
   oudere regelversie, een onbekende scope of een ongedateerd document activeert niet.
4. **De commerciële groei is vandaag 0 nieuwe Amazon-aanbiedingen.** Dat is geen procesfout maar
   één ontbrekende bron: **alle 4.960 kandidaten met een onafhankelijke bron zijn onderdeelniveau
   (PART_ONLY)**. Zij bewijzen dat het onderdeel bestaat, niet dat deze ASIN dat onderdeel is.
   Met een bewezen ASIN-relatie zouden **184 kandidaten** alle overige voorwaarden al halen. Dat
   is de enige stap tussen de huidige stand en 184 nieuwe kooplinks.

De productiestand is ongewijzigd gebleven: **3.475** ACTIVE Amazon-aanbiedingen (1.638 NL /
1.837 DE), **13.650** ACTIVE eBay-aanbiedingen, **7.545** unieke koopbare onderdelen NL en
**3.755** DE. Er is niets geactiveerd en niets ingetrokken.

---

## 2. Meetpunten vóór en na

Live gemeten via `https://www.stihldecoder.nl/api/database-monitor/coverage.json` om **17:35Z**
(commit `e2902d9`) en reproduceerbaar gemeten met
`node scripts/wave10c_evidence_enrichment.mjs` over **9.023** archiefkandidaten.

| Meetpunt | Wave 10B | Wave 10C | Verschil |
|---|---:|---:|---:|
| NEEDS_EVIDENCE (archief) | 8.237 | 8.909 | +672 |
| REJECTED (archief) | 786 | 114 | −672 |
| Bewezen mismatch (ander onderdeelnummer) | niet gemeten | 60 | — |
| Complete machine (terecht afgewezen) | 54 | 54 | 0 |
| Merk vastgelegd uit titelvermelding | 0 | 449 | +449 |
| Aftermarket-merk uit titelvermelding | 0 | 68 | +68 |
| Alleen winkelnaam, geen merk | 6.884 (5.649 + 1.235) | 937 + 1.628 | zie §4 |
| Gevalideerde GTIN toegevoegd | 0 | 234 | +234 |
| Onafhankelijke bron aanwezig | 4.960 | 4.960 | 0 |
| Waarvan onderdeelniveau (PART_ONLY) | 4.960 | 4.960 | 0 |
| Kandidaten die met ASIN-relatiebewijs zouden activeren | 74 | **184** | +110 |
| ACTIVE Amazon-aanbiedingen | 3.475 | 3.475 | 0 |
| Unieke koopbare onderdelen NL | 7.545 | 7.545 | 0 |
| Unieke koopbare onderdelen DE | 3.755 | 3.755 | 0 |

De stijging van NEEDS_EVIDENCE is dezelfde 672 als de daling van REJECTED: het is een
herclassificatie, geen nieuwe werkvoorraad.

### 2a. Waarom 184 nu niet activeert

De keten is compleet op één schakel na:

| Voorwaarde | Status |
|---|---|
| Canoniek onderdeelnummer | ✅ 9.023 kandidaten |
| Exact onderdeelnummer in de titel | ✅ 8.958 (672 daarvan in de omschrijving) |
| Merk bewezen | ✅ 7.051 |
| Levering NL met vastgelegde bestemming | ✅ 4.449 (Wave 10B) + 10 overlay |
| Onafhankelijke bron voor het onderdeel | ✅ 4.960 |
| **Onafhankelijke bron die deze ASIN aan dat onderdeel koppelt** | ❌ **0** |

Zonder die laatste schakel is een ASIN-claim niet te onderbouwen. De regel staat in
`AGENTS.md` §4 en is niet versoepeld.

---

## 3. P0 — de 74 bijna-kandidaten

De 74 kandidaten uit Wave 10B zijn opnieuw gemeten. Na de correcties in §4 en §5 is het aantal
kandidaten dat **uitsluitend** op de ASIN-relatie wacht gestegen naar **184**: de merk- en
titelcorrecties hebben 110 kandidaten uit andere blokkades gehaald en zij wachten nu op dezelfde
laatste schakel.

Aanvulling is geprobeerd met elke lokaal toegestane bron:

| Bron | Uitkomst |
|---|---|
| Bewijsarchief (43 bestanden, 19.407 controles) | gelezen; 4.960 onderdeelnummers met bron-URL |
| `data/sources/ghs_stihl_source_ledger.json` (16.522 records) | gelezen; **0 records met een ASIN-veld, 0 met een GTIN** |
| Private kennisbank | `KNOWLEDGE_BANK_ACCESS_UNAVAILABLE` in deze omgeving (zie §9) |
| Amazon Creators API | `MISSING_ENV` (geen client-id/secret) |
| SiteStripe-batch (`data/affiliate/amazon_sitestripe_candidates.json`) | bestand bestaat niet |
| Leveranciersfeed / bestaande links | niet geconfigureerd |
| GTIN-keten (merk + MPN + GTIN) | **niet mogelijk**: geen enkele onafhankelijke bron in de repo bevat een GTIN |

De GTIN-keten uit §3 van de opdracht is dus geïmplementeerd als voorwaarde (een gevalideerde
GTIN wordt nu vastgelegd met herkomst), maar levert geen match op: er is geen onafhankelijk
record met hetzelfde GTIN. Een keten bouwen op alleen de Amazon-pagina zou een
kooplink zichzelf laten bewijzen; dat is niet toegestaan.

---

## 4. Merkverrijking — 449 + 68 records

De oude import nam het byline-veld over. Staat daar een winkelnaam, dan werd het merk onbruikbaar
(`BRAND_NOT_VERIFIABLE`) of leeg (`MISSING_BRAND`).

Nieuw: `deriveBrandEvidence()` met herkomst per record.

| Herkomst | Records |
|---|---:|
| `ARCHIVE_BYLINE` (bestaand veld, geen winkelnaam) | 6.534 |
| `TITLE_PRODUCT_BRAND_MENTION` (nieuw) | 449 |
| `TITLE_AFTERMARKET_BRAND_MENTION` (nieuw) | 68 |
| Geen merk (`STORE_NAME_ONLY` / `MISSING`) | 937 + 1.628 |

De titelvermelding telt alleen als merkaanroeping:

- **wel**: `Stihl OEM …`, `Originele Stihl …`, `STIHL 0000 930 2246 …`, of een titel die met het
  merk begint vóór een productnaam;
- **niet**: `geschikt voor Stihl MS 261` (compatibiliteit), `ersetzt Stihl …` (vervanging),
  `Replacement … Stihl …`, of een winkelnaam (`… Store openen`, `GmbH`, `Shop`).

Een winkelnaam wordt nooit een fabrikantmerk. Een aftermarket-aanbieding wordt nooit origineel
STIHL: die krijgt `MANUFACTURER_AFTERMARKET` en de bestaande Two-Gate-classificatie.

---

## 5. Herstel van onterechte REJECTED-statussen

`EXACT_PART_NUMBER_NOT_IN_TITLE` was een afwijzing. Het is nu een bewijsstatus:

| Situatie | Nieuwe status | Aantal |
|---|---|---:|
| Onderdeelnummer staat in de omschrijving of bullets | NEEDS_EVIDENCE (`TITLE_MISSING_PART_NUMBER_BODY_MENTIONS_PART`) | 639 |
| Nergens vermeld, geen tegenspraak | NEEDS_EVIDENCE (`TITLE_MISSING_PART_NUMBER`) | 33 |
| **Ander** canoniek onderdeelnummer in de titel | REJECTED (`PROVEN_MISMATCH_DIFFERENT_PART_NUMBER`) | 60 |
| Complete machine in de titel | REJECTED (bestaande regel) | 54 |

Geen enkele kandidaat is op modelnaam of algemene compatibiliteit geactiveerd; de titel-eis voor
activatie blijft staan. Meerdere onderdeelnummers (580), kits en assemblages (349) en
supersessions blijven NEEDS_EVIDENCE.

---

## 6. P0 — de 29 runtime-overlay-aanbiedingen

De overlay bevat 29 aanbiedingen: 15 uit eigenaarvrijgave 113D en 14 uit 115A (30 records in de
twee documenten, drie aanbiedingen staan in beide). Elke aanbieding is opnieuw beoordeeld met de
huidige regels, met aanvulling uit een tweede archiefcontrole van dezelfde ASIN.

| Uitkomst | Aantal |
|---|---:|
| Volledig bewezen, ACTIVE behouden | 0 |
| Bewijs aangevuld uit tweede archiefcontrole | 10 |
| Nog onvoldoende bewijs (opschorten als directe kooplink) | 27 |
| Aantoonbare mismatch (REJECTED) | 0 |

Twee blokkades blijven:

- **26 aanbiedingen**: de onafhankelijke bron noemt het onderdeel, niet de ASIN
  (`INDEPENDENT_ASIN_RELATION_UNSUPPORTED`).
- **4 aanbiedingen**: geen vastgelegde Nederlandse bestemming
  (`NL_DESTINATION_NOT_EVIDENCED`). Voor deze vier bestaan geen tweede archiefcontrole met
  bestemming.

Een Duits aanbod met Duitse levering is apart beoordeeld en hoeft niet naar Nederland te
verzenden; de NL- en DE-leveringsvoorwaarden blijven gescheiden.

Het opschortingsmechanisme staat klaar in `src/affiliate/AmazonOverlayEvidencePolicy.js` en wordt
in `AmazonActiveOfferSet` toegepast. Het is **opt-in**:
`AMAZON_OVERLAY_EVIDENCE_ENFORCEMENT=true` maakt het actief. Zonder die variabele blijven de
kooplinks staan, zodat een deploy geen 29 live links stilzwijgend verwijdert. De kandidaat blijft
in beide gevallen bewaard en de pagina valt terug op de zoeklink.

### Uitkomst per aanbieding

| Onderdeel | ASIN | Markt | Status | Reden | Besluit |
|---|---|---|---|---|---|
| 00009302246 | B007TJKHYE | amazon.nl | NEEDS_EVIDENCE | NL_DESTINATION_NOT_EVIDENCED | SUSPEND_AS_VERIFIED_BUY_LINK_KEEP_CANDIDATE |
| 41197136500 | B08231R2TG | amazon.nl | NEEDS_EVIDENCE | INDEPENDENT_ASIN_RELATION_UNSUPPORTED | SUSPEND_AS_VERIFIED_BUY_LINK_KEEP_CANDIDATE |
| 11236403200 | B0CGF1XXF1 | amazon.nl | NEEDS_EVIDENCE | INDEPENDENT_ASIN_RELATION_UNSUPPORTED | SUSPEND_AS_VERIFIED_BUY_LINK_KEEP_CANDIDATE |
| 41266427600 | B0078DKQ2Y | amazon.nl | NEEDS_EVIDENCE | NL_DESTINATION_NOT_EVIDENCED | SUSPEND_AS_VERIFIED_BUY_LINK_KEEP_CANDIDATE |
| 42287106050 | B01H5K2UU0 | amazon.nl | NEEDS_EVIDENCE | INDEPENDENT_ASIN_RELATION_UNSUPPORTED | SUSPEND_AS_VERIFIED_BUY_LINK_KEEP_CANDIDATE |
| 30050003905 | B003RJPS58 | amazon.nl | NEEDS_EVIDENCE | INDEPENDENT_ASIN_RELATION_UNSUPPORTED | SUSPEND_AS_VERIFIED_BUY_LINK_KEEP_CANDIDATE |
| 11231950400 | B012X0LAWG | amazon.nl | NEEDS_EVIDENCE | NL_DESTINATION_NOT_EVIDENCED | SUSPEND_AS_VERIFIED_BUY_LINK_KEEP_CANDIDATE |
| 41801201800 | B0D22CLS1S | amazon.nl | NEEDS_EVIDENCE | NL_DESTINATION_NOT_EVIDENCED | SUSPEND_AS_VERIFIED_BUY_LINK_KEEP_CANDIDATE |
| 42411201800 | B07HB6VVN5 | amazon.nl | NEEDS_EVIDENCE | INDEPENDENT_ASIN_RELATION_UNSUPPORTED | SUSPEND_AS_VERIFIED_BUY_LINK_KEEP_CANDIDATE |
| 40037102115 | B0H1HNDP5C | amazon.nl | NEEDS_EVIDENCE | INDEPENDENT_ASIN_RELATION_UNSUPPORTED | SUSPEND_AS_VERIFIED_BUY_LINK_KEEP_CANDIDATE |
| 41377103800 | B007TK0IEW | amazon.nl | NEEDS_EVIDENCE | INDEPENDENT_ASIN_RELATION_UNSUPPORTED | SUSPEND_AS_VERIFIED_BUY_LINK_KEEP_CANDIDATE |
| 00003505802 | B0FT3JB9BR | amazon.nl | NEEDS_EVIDENCE | INDEPENDENT_ASIN_RELATION_UNSUPPORTED | SUSPEND_AS_VERIFIED_BUY_LINK_KEEP_CANDIDATE |
| 11237909900 | B005KQXL9Q | amazon.nl | NEEDS_EVIDENCE | INDEPENDENT_ASIN_RELATION_UNSUPPORTED | SUSPEND_AS_VERIFIED_BUY_LINK_KEEP_CANDIDATE |
| 42411953501 | B083QQ5KCG | amazon.nl | NEEDS_EVIDENCE | INDEPENDENT_ASIN_RELATION_UNSUPPORTED | SUSPEND_AS_VERIFIED_BUY_LINK_KEEP_CANDIDATE |
| 41801602000 | B082T28QD6 | amazon.nl | NEEDS_EVIDENCE | NL_DESTINATION_NOT_EVIDENCED | SUSPEND_AS_VERIFIED_BUY_LINK_KEEP_CANDIDATE |
| 30030006813 | B003ZULE7K | amazon.nl | NEEDS_EVIDENCE | INDEPENDENT_ASIN_RELATION_UNSUPPORTED | SUSPEND_AS_VERIFIED_BUY_LINK_KEEP_CANDIDATE |
| 00009580923 | B003RJX3DC | amazon.de | NEEDS_EVIDENCE | INDEPENDENT_ASIN_RELATION_UNSUPPORTED | SUSPEND_AS_VERIFIED_BUY_LINK_KEEP_CANDIDATE |
| 94900007900 | B01HHOO9US | amazon.de | NEEDS_EVIDENCE | INDEPENDENT_ASIN_RELATION_UNSUPPORTED | SUSPEND_AS_VERIFIED_BUY_LINK_KEEP_CANDIDATE |
| 11211201617 | B00JW5Y2N0 | amazon.de | NEEDS_EVIDENCE | INDEPENDENT_ASIN_RELATION_UNSUPPORTED | SUSPEND_AS_VERIFIED_BUY_LINK_KEEP_CANDIDATE |
| 00003500520 | B01A9F2XRS | amazon.de | NEEDS_EVIDENCE | INDEPENDENT_ASIN_RELATION_UNSUPPORTED | SUSPEND_AS_VERIFIED_BUY_LINK_KEEP_CANDIDATE |
| 42231901001 | B007TK1I9Q | amazon.nl | NEEDS_EVIDENCE | INDEPENDENT_ASIN_RELATION_UNSUPPORTED | SUSPEND_AS_VERIFIED_BUY_LINK_KEEP_CANDIDATE |
| 94900007915 | B001OKDAY8 | amazon.nl | NEEDS_EVIDENCE | INDEPENDENT_ASIN_RELATION_UNSUPPORTED | SUSPEND_AS_VERIFIED_BUY_LINK_KEEP_CANDIDATE |
| 94900007850 | B000PCAEF4 | amazon.nl | NEEDS_EVIDENCE | INDEPENDENT_ASIN_RELATION_UNSUPPORTED | SUSPEND_AS_VERIFIED_BUY_LINK_KEEP_CANDIDATE |
| 30050003905 | B003RJPS58 | amazon.nl | NEEDS_EVIDENCE | INDEPENDENT_ASIN_RELATION_UNSUPPORTED | SUSPEND_AS_VERIFIED_BUY_LINK_KEEP_CANDIDATE |
| 07813198410 | B007TJKHVM | amazon.nl | NEEDS_EVIDENCE | INDEPENDENT_ASIN_RELATION_UNSUPPORTED | SUSPEND_AS_VERIFIED_BUY_LINK_KEEP_CANDIDATE |
| 00009302619 | B00KVFL7L0 | amazon.nl | NEEDS_EVIDENCE | INDEPENDENT_ASIN_RELATION_UNSUPPORTED | SUSPEND_AS_VERIFIED_BUY_LINK_KEEP_CANDIDATE |
| 41331241500 | B014FFPQEA | amazon.de | NEEDS_EVIDENCE | INDEPENDENT_ASIN_RELATION_UNSUPPORTED | SUSPEND_AS_VERIFIED_BUY_LINK_KEEP_CANDIDATE |
| 40037102115 | B0H1HNDP5C | amazon.de | NEEDS_EVIDENCE | BRAND_NOT_VERIFIABLE | SUSPEND_AS_VERIFIED_BUY_LINK_KEEP_CANDIDATE |
| 11236403200 | B0CGF1XXF1 | amazon.de | NEEDS_EVIDENCE | INDEPENDENT_ASIN_RELATION_UNSUPPORTED | SUSPEND_AS_VERIFIED_BUY_LINK_KEEP_CANDIDATE |
| 11286403206 | B00NMXNN10 | amazon.de | NEEDS_EVIDENCE | INDEPENDENT_ASIN_RELATION_UNSUPPORTED | SUSPEND_AS_VERIFIED_BUY_LINK_KEEP_CANDIDATE |

---

## 7. Bewijsarchitectuur afgerond

| Aandachtspunt | Oude toestand | Nieuwe toestand |
|---|---|---|
| `independent_evidence_scope` ontbreekt of is onbekend | werd geaccepteerd | **fail-closed**: alleen `ASIN_PART_RELATION` telt, anders NEEDS_EVIDENCE |
| `independent_evidence_checked_at` ontbreekt | viel terug op de datum van vandaag | **blijft onbekend**; een ongedateerd document geeft NEEDS_EVIDENCE (`INDEPENDENT_EVIDENCE_UNDATED`) |
| Regelversie bij activatie | niet vastgelegd | elke aanbieding draagt `rules_version` + `rules_evaluated_at`; een oudere versie activeert niet |
| MPN-herkomst | `GENUINE_STIHL` vulde het MPN zonder herkomst | herkomst `CANONICAL_STIHL_PART_NUMBER`, nooit als waargenomen waarde gepresenteerd |
| Bewijsdatum in de bronlijst | werd aangevuld met de huidige datum | blijft `null` als hij onbekend is |

Alle activatiepaden zijn nagelopen:

| Pad | Resultaat |
|---|---|
| Continuous Worker (`runAmazonContinuousCycle`) | heroordeelt elke kandidaat bij elke cyclus; regelversie wordt vastgelegd |
| Owner Release (`runReleasedActivation`) | dezelfde beoordeling; een vrijgave vervangt geen ontbrekend bewijs |
| Runtime-overlay (`AmazonActiveOfferSet`) | Two-Gate plus de nieuwe evidence-review |
| Handmatige vrijgave | zelfde functie als Owner Release |
| Batch-import (archief, SiteStripe, feed, bestaande links) | dezelfde bronregels en dezelfde engine |
| Herstel uit oude archieven | dezelfde import; geen oude status wordt vertrouwd |

Een eigenaarvrijgave is een toestemming, geen bewijs: `runReleasedActivation` roept
`evaluateAmazonCandidate` aan en activeert alleen bij `READY_FOR_ACTIVATION`.

---

## 8. Runtime-wachtrij gereconcilieerd

De 23 READY-statussen zijn beoordelingen van vóór de huidige regels. Nieuw:
`reconcileQueueEvaluations()` in `AmazonContinuousEngine.js`.

- elke open kandidaat wordt opnieuw beoordeeld met de huidige regels;
- de status, de regelversie en de redenen worden vastgelegd;
- een ACTIVE- of ALREADY_ACTIVE-aanbieding wordt nooit aangeraakt;
- geen kandidaat wordt verwijderd;
- een READY met een oudere `evidence_rules_version` kan niet activeren: `activateContinuousOffer`
  weigert (`EVIDENCE_RULES_VERSION_STALE`) en de worker beoordeelt eerst opnieuw.

De productiewachtrij staat op Render (`/var/data`) en is zonder beheerssleutel niet leesbaar
(`/intern/amazon-continuous` geeft HTTP 401). De reconciliatie is daarom als functie en als test
geleverd, niet als productiemutatie. De 23 oude statussen kunnen na de deploy niet meer tot
activatie leiden.

---

## 9. Geautoriseerde productbronnen — stand en exacte stappen

| Bron | Stand | Wat het oplevert |
|---|---|---|
| Bewijsarchief | ✅ actief | 9.023 kandidaten, 4.460 onderdeelnummers met bron-URL |
| Private kennisbank (`gel2701/stihl-knowledge-bank-derived`) | ⚠️ alleen via GitHub Actions | 4.749 records, 1.720 bruikbaar, **151 OEM-nummers**, 302 modellen |
| Amazon Creators API | ❌ geen referenties | ASIN-identiteit per zoekopdracht → **de 184 kandidaten** |
| SiteStripe-batch | ❌ geen bestand | owner-bewijs per productlink |
| Leveranciersfeed | ❌ niet geconfigureerd | ASIN + GTIN + merk uit leveranciersdocumentatie |
| Bestaande directe links | ❌ niet geconfigureerd | herevaluatie van eerdere links |

### Gevonden en hersteld: de kennisbankimport las het verkeerde veld

`scripts/wave8i_knowledge_recovery.mjs` las `knowledgeBank.evidence.parts`. Het manifest publiceert
die waarde als `knowledgeBank.evidence.oem_numbers`. Daardoor meldde de cloudrun
`part_numbers: 0` terwijl de bank **151 OEM-nummers** bevatte. Het veld is hersteld; de volgende
cloudrun importeert en rapporteert de 151 nummers.

De kennisbank is in deze omgeving niet leesbaar (`KNOWLEDGE_BANK_ACCESS_UNAVAILABLE`): de
Windows-map ontbreekt en de private repo vereist `KNOWLEDGE_BANK_DEPLOY_KEY`. De run van
13 december (`49106833614`) bewijst dat de sleutel in GitHub Actions werkt.

### Eenmalige configuratie die 184 kooplinks vrijgeeft

**Optie A — Amazon Creators API (aanbevolen, geen handwerk per product):**

1. Open het Amazon Associates-dashboard en vraag Creators API-toegang aan voor de twee
   bestaande tags (`srihldecoder2-21`, `srihldecode00-21`).
2. Zet in Render → `stihl-decoder` → Environment:
   `AMAZON_CREATORS_CLIENT_ID`, `AMAZON_CREATORS_CLIENT_SECRET`.
3. Zet daarna `AMAZON_CONTINUOUS_ACTIVATION_ENABLED=true`.
   De worker draait dan met de bestaande daglimiet (200) en batchgrootte (5).

**Optie B — SiteStripe-batch (handmatig, direct bewijs per link):**

1. Kopieer per product de SiteStripe-link (NL of DE).
2. Zet de regels in `data/affiliate/amazon_sitestripe_candidates.json`:
   `{ "candidates": [{ "part_number": "11230302016", "asin": "B0…", "marketplace": "amazon.nl" }] }`
3. De bron wordt bij de volgende cyclus gelezen; prioriteit 100.

**Optie C — bestaande beheersroute (nu al mogelijk):** de eigenaarvrijgave op
`/intern/amazon-continuous/owner-release` met het beheer-token. Die route vraagt geen nieuwe
bron, maar accepteert alleen kandidaten die de huidige regels halen.

---

## 10. eBay-autonomie

De eerstvolgende reguliere geplande dagrun is **15 december 08:30Z**. Ik kan die run niet
afwachten binnen deze opdracht en claim dus geen bewezen schedule-trigger.

Stand bij afsluiten:

- vandaag is er **geen** scheduled run uitgevoerd; de enige run is de handmatige inhaalrun
  `49282221888` van 12:05Z (654 calls, +83 aanbiedingen, quotum 4.370/5.000);
- de nieuwe guard en het duurzame ledger staan op productie sinds `2effeba`;
- er is geen tweede batch gestart en geen dubbel quotum verbruikt.

Te controleren bij de run van 15 december: `event: schedule`, een ledgerrecord met
`COMMERCIAL_RUN_COMPLETED` of `COMMERCIAL_RUN_COMPLETED_NO_NEW_OFFERS`, API-verbruik onder
5.000, de automatische PR, CI en de merge.

---

## 11. Meetbare doelen

| Doel | Stand 17:35Z | Afstand |
|---|---:|---:|
| 3.500 ACTIVE Amazon | 3.475 | 25 |
| 4.000 ACTIVE Amazon | 3.475 | 525 |
| 4.000 unieke koopbare onderdelen DE | 3.755 | 245 |
| 8.000 unieke koopbare onderdelen NL | 7.545 | 455 |

De dichtstbijzijnde stap is 184 aanbiedingen (ASIN-relatiebewijs, §9). Daarna resteert de
merkblokkade: 4.911 kandidaten met een winkelnaam en zonder merkaanroeping. Die groep vraagt een
leveranciersfeed of SiteStripe-data, geen nieuwe regel.

---

## 12. Release

| Onderdeel | Waarde |
|---|---|
| Branch | `freebuff/3bf727302c64121fb383f69f` |
| Head vóór merge | `f3690ca515fc73a2a8533c4ebba2809120b2107f` |
| PR | #392 |
| CI-run | `49350552838` — success (quality-gate, trust-audit, browser-e2e, 6 contractshards, node-contract-tests) |
| Squash-merge op `main` | `f1fbf4ae68fa5057f643cb66051290657b86d93f` |
| Merge-methode | squash, geen bypass |
| Render-deploy | `f1fbf4a`, `deployed_at 2026-12-14T17:48:24Z` |
| Codex Review | niet gebruikt |

Na de deploy live gecontroleerd (`/api/version` = `f1fbf4a`,
`/api/database-monitor/coverage.json` om 17:48Z, `/database-monitor/` HTTP 200):
3.475 ACTIVE Amazon (1.638 NL / 1.837 DE), 2.173 unieke Amazon-onderdeelnummers,
overlay 29 aanbiedingen met `overlay_rejected: 0` (handhaving staat uit), 13.650 ACTIVE eBay,
7.545 unieke koopbare onderdelen NL en 3.755 DE. De stand is gelijk aan de meting vóór de deploy:
deze wave activeert en verwijdert niets.

Gerichte lokale tests: `npm run test:gate`, `tests/wave10c_evidence_recovery.test.js` (8 tests),
`tests/wave10b_continuous_commercial_growth.test.js` (13 tests), `tests/wave10a_*`,
`tests/phase113_amazon_continuous_engine.test.js`.

---

## 13. Wat niet is gelukt en waarom

1. **0 nieuwe Amazon-activaties.** Eén bron ontbreekt: een onafhankelijke ASIN-relatie. Geen
   enkele lokale bron bevat een ASIN of GTIN die aan een onderdeel is gekoppeld.
2. **De 29 overlay-aanbiedingen zijn niet opgeschort.** Dat vereist een productiemutatie in
   `/var/data`; die vraagt het beheer-token of de environmentvariabele hierboven. Het mechanisme
   staat klaar en is getest.
3. **De 23 runtime-READY-statussen zijn niet in productie herschreven.** Zelfde reden. De code
   voorkomt dat zij nog kunnen activeren.
4. **De kennisbank is hier niet leesbaar.** De importfout is hersteld; de cloudrun moet opnieuw
   draaien om de 151 OEM-nummers te importeren.
5. **De geplande eBay-run van 15 december is nog niet bewezen.** Die valt buiten dit tijdvak.

Geen veiligheidsvoorwaarde is versoepeld, geen bewijs verzonnen en geen bestaande ACTIVE-aanbieding
verwijderd.
