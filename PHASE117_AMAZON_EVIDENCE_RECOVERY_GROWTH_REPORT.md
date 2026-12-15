# Fase 117 — Amazon Evidence Recovery & First Buy-Link Expansion

**Datum:** 2026-12-15 · **Scope:** Amazon.nl en Amazon.de · **Productie:** Render / https://www.stihldecoder.nl

## 1. Samenvatting

Fase 117 heeft bestaande archiefwaarnemingen (22 archieffasen, 18.971 productwaarnemingen) hergebruikt om ontbrekend bewijs van bestaande kandidaten aan te vullen. Er is niets extern opgehaald: geen scraping, geen nieuwe diensten, geen nieuwe affiliate-engine, geen wijzigingen aan eBay.

Uitkomst:

- **318** kandidaten zijn opnieuw `READY_FOR_ACTIVATION` (alle Route B `AMAZON_LISTING_COMPATIBLE`, 0 Route A).
- **21** aanbiedingen zijn via de bestaande `activate-released`-route in productie geactiveerd (alles Amazon.de, 22 eigenaarreleases `117a1`…`117a22`, max. 15 per release, unieke approval-id's).
- **1 nieuwe eerste koopmogelijkheid**: onderdeel `00009302247` (ASIN `B00BD38190`), het onderdeel met de hoogste prioriteit uit de leveringsgevallen. Dit onderdeel had vóór Fase 117 geen enkele directe kooplink en is nu direct koopbaar.
- **6 van de 6 leveringsgevallen** zijn opgelost en geactiveerd, waaronder `00009302247`.
- **1.014** kandidaten kregen automatisch merkinformatie uit gedateerde waarnemingen.
- **0** van de 5 opgeschorte overlayaanbiedingen zijn hersteld; zij blijven `NEEDS_EVIDENCE` en tonen geen kooplink.
- De 99 links uit Fase 116 zijn na deployment alle 99 gecontroleerd; geen enkel probleem.

## 2. Meetpunten

| Meetpunt | Resultaat |
|---|---:|
| Van 99 ACTIVE-links gecontroleerd | 99 |
| Correct zichtbare links | 99 (44 `VISIBLE_PRIMARY`, 55 `COVERED_BY_OTHER_OFFER`, 0 `NOT_VISIBLE`) |
| Links met fouten | 0 |
| Bestaande overlayaanbiedingen hersteld | 0 |
| Leveringsgevallen opgelost | 6 |
| Merkbewijs automatisch aangevuld | 1.014 |
| Kandidaten opnieuw READY | 318 |
| Nieuwe ACTIVE Amazon.nl | 0 |
| Nieuwe ACTIVE Amazon.de | 21 |
| Nieuwe unieke Amazon-onderdelen | 2 (2.178 → 2.180) |
| Nieuwe eerste koopmogelijkheden | 1 (`00009302247`) |
| Nieuwe onderdeel-ASIN-relaties | 21 |
| Kandidaten behouden als NEEDS_EVIDENCE | 8.593 |
| Bewezen conflicten | 702 ASIN-waarnemingen noemen een ander onderdeelnummer (titelherstel geblokkeerd); 112 kandidaten `REJECTED` |
| Totale Amazon ACTIVE | 3.595 (was 3.574) |
| Unieke onderdelen met Amazon-link | 2.180 |
| Unieke onderdelen met Amazon- of eBay-kooplink | 7.546 (was 7.545) |
| Nieuwe GSC-modeldekking | MS 201: 0 · MS 261: +1 Amazon-aanbieding (`00006421240`) · MS 880: 0 · FS 90: 0 · MS 200: 0 · nieuwe koopbare onderdelen per model: 0 |
| Scheduler operationeel | Ja — laatste geslaagde cyclus 2026-12-15T01:40:25Z, niet gepauzeerd, geen kill-switch; 149 runtime-geactiveerde overlay-aanbiedingen |
| CI-status | Groen: `node-contract-tests`, `trust-audit`, `browser-e2e` op `05c59ab` |
| PR-nummer | #404 (meting, herstelmodule, releases), #405 (leveringsbron), #406 (registervelden bij bestaande NL-levering); rapport in eigen PR |
| Productiecommit | `87283e0370ed0f0904f968b9e2fa38a1d95d81c2` |

## 3. Bewijsherstel (Route A/B/C)

Per kandidaat is de sterkste **gedateerde** waarneming van hetzelfde ASIN gebruikt (`src/affiliate/AmazonEvidenceRecovery.js`):

| Veld | Aangevuld | Bron |
|---|---:|---|
| Merk | 1.014 | gedateerde productwaarneming, fabrikantveld of MPN-koppeling van hetzelfde ASIN |
| Levering (`ships_to_nl` / scheepvaartbron) | 269 | archiefcontrole van de productpagina (`glowLoc`, bezorgblok) |
| Titel | 1.758 | archiefwaarneming van hetzelfde ASIN |
| GTIN | 162 | geldige GTIN-bron in de waarneming |
| Conflicten (titel geblokkeerd) | 702 | waarneming van hetzelfde ASIN noemt een ander onderdeelnummer |

Merkbewijs komt nooit uit een winkelnaam, "geschikt voor STIHL", categorie of aanname. Aftermarket blijft aftermarket. Een ASIN met een tegenstrijdig onderdeelnummer levert geen titelherstel. Elke aanvulling bewaart waarde, bron, waarnemingsdatum, bewijssoort, ASIN, onderdeelnummer en conflicten (provenance per kandidaat in `output/phase117/phase117_evidence_recovery.json`).

## 4. Controle van de 99 Fase 116-links

`scripts/phase117_link_verification.mjs` controleert alle 99 aanbiedingen via de eigen onderdeelpagina's: HTTP 200, juiste ASIN, juiste marketplace, affiliate-tag, directe kooplink of dekking door een andere aanbieding op dezelfde pagina, geen dubbele of tegenstrijdige aanbieding, geen foutmelding.

- 99/99 in orde, 0 problemen, 0 fouten hersteld of aanbiedingen verwijderd.
- `VISIBLE_PRIMARY` 44, `COVERED_BY_OTHER_OFFER` 55 (één koopknop per pagina is bestaand ontwerp), `NOT_VISIBLE` 0.
- Resultaat: `output/phase117/link_verification.json` en `.md`.

## 5. De 5 opgeschorte overlayaanbiedingen

Alle vijf zijn opnieuw beoordeeld tegen de archiefwaarnemingen. Uitkomst: 0 hersteld. Redenen: 4× geen vastgelegde bezorgbestemming in de waarneming, 1× niet-verifieerbaar merk. Aanvullend is gecontroleerd of een DE-leveringsbewijs een NL-aanbod kan dekken; dat is niet toegestaan. Alle vijf blijven `NEEDS_EVIDENCE`; er wordt geen onbewezen kooplink getoond.

## 6. De 6 leveringsgevallen

| Onderdeelnummer | ASIN | Uitkomst |
|---|---|---|
| `00009302247` | `B00BD38190` | opgelost, geactiveerd (117a1) — **eerste koopmogelijkheid** |
| `00006421240` | `B07MSGTCFY` | opgelost, geactiveerd (117a2) |
| `00009302340` | `B0784GH8Z8` | opgelost, geactiveerd (117a2) |
| `40067102126` | `B072JGRWM4` | opgelost, geactiveerd (117a12) |
| `42031410301` | `B007TK0FOA` | opgelost, geactiveerd (117a18) |
| `07813198410` | `B007TJKHVM` | opgelost, geactiveerd (117a4) |

Het archief bevat voor alle zes een gedateerde waarneming met NL-bezorging (`glowLoc: Nederland`, bezorgblok aanwezig). De eerste activatiepoging strandde op drie verplichte registervelden voor een Duits aanbod (`shipping_evidence_url`, `shipping_evidence_description`, `shipping_checked_at`): het herstel vulde die niet wanneer `ships_to_nl` al waar was. Na de fix (PR #405 en #406) zijn alle zes geactiveerd. De omschrijving gebruikt de vastgelegde bezorglocatie (`Waargenomen bezorglocatie: Nederland`) en de controledatum van de waarneming; er is niets verzonnen.

Eindcontrole op de zes onderdeelpagina's: alle zes tonen een directe affiliate-kooplink. Voor `00009302247`, `00006421240`, `40067102126` en `42031410301` is dat de nieuwe DE-link; voor `00009302340` en `07813198410` is de DE-aanbieding actief en wint een bestaande NL-aanbieding de knop (`COVERED_BY_OTHER_OFFER`).

## 7. Prioriteit en verwerking van 9.023 kandidaten

Volgorde: A eerste koopmogelijkheid → B eerste Amazon-link → C GSC-modellen → D extra marktplaatsdekking → E extra aanbiedingen.

| Tier | READY | Geactiveerd |
|---|---:|---:|
| A (eerste koopmogelijkheid) | 1 | 1 |
| B (eerste Amazon-link) | 4 | 1 |
| C (GSC-modellen) | 0 | 0 |
| D (extra marktplaatsdekking) | 3 | 3 |
| E (extra aanbiedingen) | 310 | 16 |
| **Totaal** | **318** | **21** |

Uit de 318 READY-kandidaten bleven 297 bij de dry-run `ALREADY_ACTIVE` (bestaande aanbiedingen niet aangeraakt). De 21 nieuwe zijn geactiveerd via `activate-released`, met de bestaande Two-Gate, canonieke nummers, HistoricalMismatches, GTIN-, OEM/aftermarket-, marketplace- en leveringscontroles. Alle 22 releases zijn opgeslagen in `data/affiliate/amazon_owner_release_117a1.json` … `117a22.json` (max. 15 per release, unieke approval-id's).

De 8.593 overige kandidaten blijven `NEEDS_EVIDENCE`; de grootste blokkades zijn `BRAND_NOT_VERIFIABLE` (5.740), `MISSING_BRAND` (780), titel zonder onderdeelnummer (616), meerdere onderdeelnummers (580) en twijfelachtige set/assembly (343). De 112 `REJECTED` zijn aantoonbaar onjuiste matches (o.a. 60 bewezen andere onderdeelnummers, 52 complete machines). De queue parkeert kandidaten zonder nieuwe bewijsdatum; de daglimiet is niet gevuld met onbewezen kandidaten.

## 8. Productiemetingen

| Moment | Amazon ACTIVE | Unieke Amazon-onderdelen | NL / DE | Overlay | Unieke koopbare onderdelen |
|---|---:|---:|---|---:|---:|
| Nulmeting (`coverage_before.json`) | 3.574 | 2.178 | 1.638 / 1.936 | 128 | 7.545 |
| Na Fase 117 (`coverage_after.json`) | 3.595 | 2.180 | 1.638 / 1.957 | 149 | 7.546 |

Beide bestanden staan in `output/phase117/`. De overlay groeide met 21 aanbiedingen; de registeroffers bleven 3.579. Een nieuwe `00009302247` bracht de eerste nieuwe koopbare onderdeelset sinds de nulmeting.

## 9. Tests en CI

- `tests/phase117_evidence_recovery.test.js`: 16 tests groen (merkherkenning, afwijzing winkelnaam als merk, aftermarket, GTIN, conflictblokkade, Route B zonder extern ASIN-document, ontbrekende bewijsdatum, leveringsbestemming, registervelden, releases met unieke approval-id, publieke coverage).
- `npm run test:gate`: 7/7 groen.
- GitHub CI op `05c59ab`: `node-contract-tests`, `trust-audit`, `browser-e2e` alle groen.
- PR's: #404 (meting + herstelmodule + 22 releases), #405 (scheepvaartbron), #406 (registervelden bij bestaande NL-levering). Gemerged; productie draait `87283e0370ed0f0904f968b9e2fa38a1d95d81c2` (gecontroleerd via `/api/version`).

## 10. Reproduceerbaar

```
node scripts/phase117_evidence_recovery.mjs            # meting (lezen)
node scripts/phase117_evidence_recovery.mjs --write    # meting + 22 releases
node scripts/phase117_production_activation.mjs --dry-run
node scripts/phase117_production_activation.mjs --apply --releases 117a1,117a2,...
node scripts/phase117_link_verification.mjs
```

## 11. Machineleesbare resultaten

- `output/phase117/phase117_candidate_results.json` — alle 9.023 kandidaten met `part_number`, `asin`, `marketplace`, `evidence_status`, `evidence_route`, `reasons`, `recovered_fields`, `observation_date`, `tier` en `activated` (met `activation_at`, `release`, `approval_id`).
- `output/phase117/phase117_evidence_recovery.json` — meting, `ready_rows` met herkomst per herstelveld en de volledige kandidatenlijst.
- `output/phase117/production/activate_117aN.json` — resultaat per release.
- `output/phase117/link_verification.json` — resultaat per aanbieding van de 99 links.
- `output/phase117/ready_candidate_visibility.json` — zichtbaarheid van de 318 READY-kandidaten op hun onderdeelpagina's.
