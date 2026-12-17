# Fase 121A — Hermeting van ASIN-relatiekandidaten met Route B

**Datum:** 17 december 2026 (UTC, meting 00:02Z) · **Agent:** Agent 1 · **Branch:** `freebuff/phase121a-amazon-reassessment` · **Productie:** <https://www.stihldecoder.nl> · **Productiecommit:** `e501e46da9a7eeafb754eb53810175f9e3d653d1` (ongewijzigd)

## 1. Uitkomst in één alinea

Agent 2 is gelijktijdig met Fase 121 (eBay-acquisitie, branch `freebuff/phase121`, PR #426) bezig. Dit Agent 1-werk heet daarom Fase 121A en heeft een eigen branch (`freebuff/phase121a-amazon-reassessment`) en eigen map (`output/phase121a`).

De 338 archiefrijen die Wave 10D op 14 december onder het oude beleid als "alleen ASIN-relatie ontbreekt" mat, zijn opnieuw beoordeeld met het huidige Route B-beleid (Fase 116) en met het bestaandezelfde-ASIN-bewijsherstel (Fase 117). Van de 9.023 archiefkandidaten zijn er na herstel 318 `READY_FOR_ACTIVATION` via Route B (288 unieke onderdelen, alle `amazon.de`), tegen 275 zonder herstel. **Alle 318 zijn al gedekt in productie op dezelfde marktplaats en staan al in een eerdere eigenaarrelease of het ACTIVE-register. Er is dus 0 nieuwe kandidaten en er is geen release `121a1` geschreven.** Van de zes Fase 116-leveringsgevallen is bevestigd dat alle zes nu koopbaar zijn met een actieve `amazon.de`-aanbieding (opgelost in Fase 117); blokkade B9 is daarmee gesloten. **Nieuwe ACTIVE-aanbiedingen: 0. Nieuwe eerste koopmogelijkheden: 0.** De archiefroute is onder het huidige beleid uitgeput zonder nieuwe geautoriseerde bron.

## 2. Meetpunten

| Meetpunt | Resultaat |
|---|---|
| Archiefkandidaten opnieuw geëvalueerd | 9.023 rijen uit 22 archieffasen |
| Zonder bewijsherstel: READY / NEEDS_EVIDENCE / REJECTED | 275 / 8.634 / 114 |
| Met zelfde-ASIN bewijsherstel: READY / NEEDS_EVIDENCE / REJECTED | **318 / 8.593 / 112** |
| Kandidaten met bewijsaanvulling | 5.817 (7.281 veldaanvullingen) |
| Bewijsaanvulling per veld | titel 1.758; merk 1.014; NL-levering 269; GTIN 162; verzendbeschrijving 4.078 |
| Route B zonder onafhankelijke ASIN-relatie (READY) | **318 rijen over 288 unieke onderdelen** |
| Waarvan zonder onafhankelijke URL / met URL zonder ASIN-relatie | 106 / 212 |
| Al gedekt in productie op dezelfde marktplaats | **318 van 318** |
| Zonder Amazon-aanbieding in productie | 0 |
| Al in eerdere eigenaarrelease of ACTIVE | 318 |
| Kiesbaar voor nieuwe release | **0** |
| Nieuwe owner-release `121a1` | **Nee** — geen kandidaten; script weigert een lege of ongedateerde release |
| Nieuwe ACTIVE-aanbiedingen | **0** |
| Nieuwe unieke ASIN's / onderdeel-ASIN-koppelingen | 0 / 0 |
| Nieuwe eerste koopmogelijkheden | **0** |
| Vroegere leveringsgevallen (Fase 116 §6) opgelost in productie | **6 van 6** |
| Bestaande ACTIVE vóór en na | 3.600 → 3.600 (NL 1.638 / DE 1.962) |
| Runtime-overlay vóór en na | 154 → 154 (0 afgekeurd) |
| Unieke koopbare onderdelen vóór en na | 7.546 → 7.546 |
| Scheduler | queue 9.027; niet gepauzeerd; kill-switch uit; daglimiet 200; automatische activatie uit |
| Productiecommit vóór en na | `e501e46` → `e501e46` (geen deploy nodig) |

## 3. Hermeting van de ASIN-relatiecohort

- Referentie Wave 10D (14-12-2026, vóór Fase 116): 338 rijen over 295 onderdelen, met 226× `INDEPENDENT_ASIN_RELATION_UNSUPPORTED` en 112× `INDEPENDENT_ASIN_CORROBORATION_MISSING`. Dat was een meting onder het oude beleid waarbij een onafhankelijk ASIN-document nog verplicht was.
- Huidige meting (17-12-2026 00:02Z) met dezelfde archiefbron, de bestaande Phase 116 Route B-controle en het bestaande Phase 117-bewijsherstel uit gedateerde waarnemingen van hetzelfde ASIN: **318 rijen over 288 onderdelen** halen alle poorten zonder onafhankelijke ASIN-relatie. De 20 rijen minder dan de historische 338 zijn geen READY geworden onder de huidige regels en blijven `NEEDS_EVIDENCE` of `REJECTED`; geen van de 338 leidt tot een nieuw, ongedekt kooprecord.
- Van de 318 READY-rijen hadden er 106 geen onafhankelijke URL en 212 een URL met alleen onderdeelbewijs (`PART_ONLY`, geen ASIN-relatie). Route A kwam niet voor.
- Productiecontrole tegen `/api/database-monitor/buyable-parts.json` (23:55Z): alle 318 rijen hebben op hun eigen marktplaats (`amazon.de`) al een actieve kooplink; 288 van 288 unieke onderdelen hebben een Amazon-aanbieding. Alle 318 sleutels staan al in een eerdere eigenaarrelease (`116a*`, `117a*`, `120a1`) of het ACTIVE-register.
- Daarom is de selectie leeg: 0 kiesbare kandidaten, 0 gekozen, geen releasebestand `data/affiliate/amazon_owner_release_121a1.json`. Het script verwijdert een eventueel achtergebleven leeg releasebestand en schrijft nooit een lege release.

### 3.1 Belangrijkste overgebleven blokkades in het archief (na herstel)

| Reden | Aantal |
|---|---:|
| `BRAND_NOT_VERIFIABLE` | 5.740 |
| `MISSING_BRAND` | 780 |
| `TITLE_MISSING_PART_NUMBER_BODY_MENTIONS_PART` | 616 |
| `AMBIGUOUS_MULTIPLE_PART_NUMBERS` | 580 |
| `AMBIGUOUS_KIT_OR_ASSEMBLY` | 343 |
| `NL_DESTINATION_NOT_EVIDENCED` | 316 |
| `LISTING_EVIDENCE_UNDATED` / ontbrekend fabrikantnummer | 82 / 82 |
| `PROVEN_MISMATCH_DIFFERENT_PART_NUMBER` | 60 |
| `NO_DELIVERY_FACT` | 57 |
| `PRODUCT_TYPE_MISMATCH_COMPLETE_MACHINE` | 52 |

De grootste restblokkade is merkbewijs (6.520 rijen samen), gevolgd door titel/onderdeelnummer en multipack-/setambiguïteit. Dit is geen kwestie van opnieuw vrijgeven: er is nieuw merkbronbewijs of een nieuwe geautoriseerde productbron nodig.

## 4. Vroegere leveringsgevallen (Fase 116 §6, blokkade B9)

| Onderdeel | ASIN | Koopbaar in productie | Markten | Levermarkten | Uitkomst |
|---|---|---:|---|---|---|
| `00009302247` | `B00BD38190` | ja | `amazon.de` | `nl` | `RESOLVED_ACTIVE_IN_PRODUCTION` |
| `00006421240` | `B07MSGTCFY` | ja | `amazon.de`, `amazon.nl`, `ebay.de`, `ebay.nl` | `nl`, `de` | `RESOLVED_ACTIVE_IN_PRODUCTION` |
| `00009302340` | `B0784GH8Z8` | ja | `amazon.de`, `amazon.nl` | `nl`, `de` | `RESOLVED_ACTIVE_IN_PRODUCTION` |
| `40067102126` | `B072JGRWM4` | ja | `amazon.de`, `amazon.nl` | `nl`, `de` | `RESOLVED_ACTIVE_IN_PRODUCTION` |
| `42031410301` | `B007TK0FOA` | ja | `amazon.de`, `amazon.nl` | `nl`, `de` | `RESOLVED_ACTIVE_IN_PRODUCTION` |
| `07813198410` | `B007TJKHVM` | ja | `amazon.de`, `amazon.nl` | `nl` | `RESOLVED_ACTIVE_IN_PRODUCTION` |

Alle zes zijn in Fase 117 opgelost en geactiveerd via de bestaande route. B9 is daarom gesloten; er is geen nieuwe waarneming nodig.

## 5. Productiecontrole (geen mutatie)

- Productiecommit vóór en na: `e501e46da9a7eeafb754eb53810175f9e3d653d1` (`/api/version`, gedeployed 2026-12-17T00:03:50Z).
- `/api/database-monitor/coverage.json` vóór (23:55Z) en na (00:04Z): Amazon ACTIVE 3.600 (NL 1.638 / DE 1.962), register 3.579, overlay 154, 0 afgekeurd, 0 dubbel; eBay 13.654; unieke koopbare onderdelen 7.546 (NL 7.546 / DE 3.756); 2.180 unieke Amazon-onderdelen; geen verschil.
- Scheduler: 9.027 items, `paused:false`, `killed:false`, daglimiet 200, automatische activatie `false`; alleen `EVIDENCE_ARCHIVE` als actieve bron.
- Er is niets geactiveerd en niets aan de overlay, het register of de wachtrij gewijzigd.

## 6. Tests en checks

| Check | Uitkomst |
|---|---|
| `tests/phase121a_asin_relation_route_b.test.js` | **4/4 geslaagd** |
| `npm run test:gate` | **7/7 geslaagd** |
| `node --check` op gewijzigde modules, scripts en test | geslaagd |
| `git diff --check` | schoon |
| `scripts/phase121a_asin_relation_reassessment.mjs` | reproduceerbaar; `release_needed: false` |

De test controleert: alleen READY Route B zonder Route A telt als relatiecohort; acquisitieprioriteit op de productiedekking; de releasegrens van 15 met eerste-kooplink-eerst, uitsluiting van eerdere releases en één kandidaat per onderdeel; en dat de vastgelegde hermeting 318 READY-rijen over 288 onderdelen telt, alle 318 in productie gedekt zijn, er geen lege release wordt geschreven en de zes leveringsgevallen opgelost zijn.

## 7. Bestanden

- `src/affiliate/AsinRelationReassessment.js` — zuivere classificatie en begrensde release-selectie.
- `scripts/phase121a_asin_relation_reassessment.mjs` — reproduceerbare hermeting, bewijsherstel, productiecontrole en release-opbouw.
- `scripts/phase121a_production_activation.mjs` — bestaande `activate-released`-route met dry-run/apply (niet gebruikt in deze fase omdat er 0 kandidaten zijn).
- `tests/phase121a_asin_relation_route_b.test.js` — 4 gerichte tests.
- `output/phase121a/phase121a_reassessment.json` — volledige meting met alle 318 READY-rijen en de 6 leveringsgevallen.
- `output/phase121a/PHASE121A_READY_CANDIDATES.md` — compacte samenvatting.
- `output/phase121a/coverage_before.json`, `coverage_after.json`, `buyable_before.json`, `continuous_before.json`, `continuous_after.json`, `version_after.json` — productiestanden vóór/na.
- `docs/AGENT_COORDINATION.md` — Fase 121A en sluiting B9 geregistreerd.

## 8. Conclusie en wat nu nodig is

Fase 121A rondt de twee openstaande Agent 1-punten uit het coördinatiebestand af: de 338 ASIN-relatierijen zijn opnieuw gemeten en de 6 leveringsgevallen zijn in productie geverifieerd. De uitkomst is eerlijk nul nieuwe kooplinks: **de volledige archiefvoorraad die onder Route B aktif kan worden, is al geactiveerd of gedekt.** Meer eerste kooplinks uit dit archief zijn niet mogelijk zonder nieuwe informatie.

Wat nu nodig is:

1. **Nieuwe geautoriseerde bronnen (eigenaar):** Amazon Creators API-referenties, SiteStripe-batch of leveranciersfeed (B1–B3). Zonder één van deze bronnen komen er geen nieuwe ASIN's bij.
2. **Merken titelbewijs voor de overgebleven 6.520 rijen (Agent 2 / bron):** de merk- en titelgaten zijn de grootste resterende blokkade; dit is geen releasekwestie.
3. **Dagrun 17-12-2026 08:30Z (Agent 2):** de eerste run met Wave 10H staat nog open; die kan via de eBay-kant nieuwe eerste kooplinks opleveren en de nieuwe 500 kandidaatrijen aan Agent 1 leveren.
4. **Render-dispatcher (eigenaar):** `EBAY_DAILY_DISPATCH_ENABLED=true` en `EBAY_DAILY_DISPATCH_TOKEN` blijven nodig voor autonome dispatch (B10).

## 9. Release en productiecontrole na merge

- PR: <https://github.com/gel2701/stihl-decoder/pull/427>; head `3898dfec16d23ee7e8efb1219d7ee532afa27274`; CI groen (10 checks: `quality-gate`, 6/6 `node-contract-shard`, `node-contract-tests`, `trust-audit`, `browser-e2e`, run `49939147498`).
- Squash-merge op `main`: `0fa70a53be5ff83ed04ac83b6a9fece058fc6a74` (2026-12-17T00:17:44Z).
- Render-deploy gecontroleerd: `/api/version` meldt `commit: 0fa70a53be5ff83ed04ac83b6a9fece058fc6a74`, `environment: production`, `deployed_at: 2026-12-17T00:19:41.438Z`.
- Productie na deploy: Amazon ACTIVE 3.600 (NL 1.638 / DE 1.962), register 3.579, overlay 154, 0 afgekeurd; unieke koopbare onderdelen 7.563 (de 17 nieuwe eerste eBay-kooplinks komen van de parallelle Fase 121 van Agent 2, PR #426, squash `d15b0d4`; Amazon bleef 3.600); onderdeelpagina `/onderdeelnummer/11356401703/` HTTP 200.
