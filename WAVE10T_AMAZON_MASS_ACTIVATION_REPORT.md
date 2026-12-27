# Wave 10T — Amazon Mass Activation & German Delivery Recovery Report

**Datum:** 2026-12-27
**Beleid:** Amazon Local Delivery First (`LOCAL_MARKETPLACE_DEFAULT`, vastgelegd in `AGENTS.md` richtlijn 16 en `docs/AGENT_COORDINATION.md` §6.6)
**Productiecommit:** `08d68647d5d3ccfeebe2b3d6f5865b11b42a4b05` (live 13:34:41Z; `/api/version` environment production, database connected/persistent, schema 4)
**Releases:** `wave10t1`–`wave10t297` (max 15 kandidaten per release), **4.448/4.448 aanbiedingen ACTIVE**, **0 geblokkeerd**
**Basis vóór apply (13:11:44Z):** `19.472` ACTIVE (`15.684` eBay / `3.788` Amazon), `8.493` unieke koopbare onderdelen (`NL 7.743` / `DE 5.064` / beide `4.314`)
**Na apply (14:29:54Z):** `23.920` ACTIVE (`15.684` eBay / `8.236` Amazon), `8.498` unieke koopbare onderdelen (`NL 7.747` / `DE 5.070` / beide `4.319`)

---

## 1. Samenvatting

- De centrale policy **Amazon Local Delivery First** is leidend: `amazon.nl` lokaal NL, `amazon.de` lokaal DE, overige marktplaatsen eigen land via `LOCAL_MARKETPLACE_DEFAULT`; alleen een expliciet bewezen leveringsweigering blokkeert; grensoverschrijdend vereist apart vastgelegd bewijs; geen fictieve postcodecontrole, leveringswaarneming of datum.
- **4.448 verse READY-rijen / 1.287 onderdelen** uit de archiefherevaluatie zijn in 297 begrensde eigenaarreleases geëvalueerd en geactiveerd via de bestaande `evaluateAmazonCandidate()` en `activate-released`-route.
- De activatiefout voor lokale `amazon.de`-aanbiedingen is hersteld in PR #560 (CI 10/10 groen, squash `08d68647`): de engine gebruikt nu de centrale policy en laat vastgelegde grensoverschrijdende NL-bewijzen met hun echte datum intact, zodat de bestaande registry-eis niet langer faalt bij lokale DE-aanbiedingen.
- Gemeten productiegroei: **+4.448 Amazon-aanbiedingen** (`amazon.nl +2.177`, `amazon.de +2.271`) en overlay `+4.448`; **+28 onderdelen** met een eerste Amazon-link, **+5 nieuwe unieke koopbare onderdelen**, **+6 DE-koopbare onderdelen**, **+4 NL-koopbare onderdelen**; **0 verloren koopbare onderdelen/leveringsmarkten/marketplaces**.
- Resterende voorraad: geen ongebruikte verse READY-rijen meer; de productiewachtrij heeft na afloop `4` `READY_FOR_ACTIVATION`-rijen (buiten de 4.448-releasevoorraad), `1.155` `NEEDS_EVIDENCE`, `2.863` `DISCOVERED`, `4.790` `ACTIVE`, `198` `ALREADY_ACTIVE`, `17` `REJECTED`.
- eBay-dagrun 27-12 is afzonderlijk uitgevoerd en vastgelegd: `1.394` live calls, `105` nieuwe ACTIVE, `127` eerste DE-koopbare onderdelen, quotum `3.150/5.000`, reserve `400` en batch `1.400` gerespecteerd, geen dubbele batch.

---

## 2. Beleid en German delivery recovery

- Centrale policy `src/affiliate/AmazonLocalDeliveryPolicy.js`; Duitse ledgerlezer `src/affiliate/GermanDeliveryEvidenceLedger.js`; aangesloten op engine, registry, marktcontext, overlaypolicy, bronnen, zoekengine, koopknoppen en Database Monitor.
- Duitse archiefledger: **8 bestanden**, **4.446 rijen** gelezen, **1.887 geldige 10115-ASIN-bewijzen**, **862 afgewezen rijen** (geen fictieve waarneming/datum).
- Wave 10S-herbeoordeling: **163/163** `amazon.de`-aanbiedingen opnieuw beoordeeld; **163/163 READY** op `LOCAL_MARKETPLACE_DEFAULT`, **0** met bewezen Duitse levering, **0** valse bevestigde-leveringclaims.
- Leveringsbasis in productie vóór → na:

| Basis | NL vóór | NL na | DE vóór | DE na |
| --- | ---: | ---: | ---: | ---: |
| Totaal | `3.783` | `7.979` | `2.150` | `4.421` |
| `LOCAL_MARKETPLACE_DEFAULT` | `1.416` | `3.593` | `470` | `2.722` |
| `ACTUAL_DELIVERY_EVIDENCE` | `2.367` | `4.386` | `1.680` | `1.699` |
| Expliciete weigering | `0` | `0` | `0` | `0` |
| Cross-border onbewezen | `0` | `0` | `0` | `0` |

- De stijging van `ACTUAL_DELIVERY_EVIDENCE` voor DE (`+19`) komt overeen met de 19 geselecteerde kandidaten met vastgelegd Duits bewijs; de overige nieuwe `amazon.de`-aanbiedingen zijn lokaal DE via `LOCAL_MARKETPLACE_DEFAULT`. Nieuwe `amazon.de`-aanbiedingen met vastgelegde NL-leveringstekst behouden hun echte NL-datum als grensoverschrijdend NL-bewijs.
- Eerlijke weergave gecontroleerd: DE-pagina's tonen directe `amazon.de`-links met DE-tag en de disclaimer `Lieferung ist damit nicht bestätigt`; geen positieve tekst `Lieferung nach Deutschland bestätigt` bij alleen de lokale standaardregel.

---

## 3. Herstel van de activatiefout

**Probleem in productie:** de engine bouwde `amazon.de`-offers met `shipping_to_nl_status: 'SHIPS_TO_NL_CONFIRMED'` via de oude legacy-helper, terwijl `shipping_checked_at` op `null` werd gezet. De bestaande registry weigert die status zonder `shipping_evidence_url`, `shipping_evidence_description` en `shipping_checked_at`, waardoor kandidaten in `READY_FOR_ACTIVATION` bleven.

**Fix (PR #560, head `f7d1fc0d`, CI run `52115481257` 10/10 groen, squash `08d68647d5d3ccfeebe2b3d6f5865b11b42a4b05`):**
- `AmazonLocalDeliveryPolicy.recordedCrossBorderNlEvidenceAt()` accepteert uitsluitend een expliciete NL-leveringsstatus of waargenomen NL-leveringstekst, samen met een vastgelegd bewijsveld en een parseerbare datum. Een kale `ships_to_nl`-vlag/URL zonder leveringstekst en bewijs zonder datum blijven ongeldig; een expliciete weigering blijft blokkeren.
- `AmazonContinuousEngine`: `hasConfirmedNlDeliveryOnDe()` delegeert naar de centrale policy; `nlConfirmed` komt uit `nlPolicy.confirmed`; `shippingCheckedAt` komt uit `nlPolicy.evidence_at` (ISO) bij `ACTUAL_DELIVERY_EVIDENCE`, anders `null` (nooit een fictieve datum bij lokaal DE).
- Regressietests toegevoegd in `tests/wave10t_amazon_local_delivery.test.js`: gearchiveerd DE-bewijs met echte datum, ontbrekende datum, kale vlag, bestaande DE-marktscheiding en lokale activatie.
- Lokale simulatie vóór merge: **4.448/4.448** kandidaten evalueren `READY_FOR_ACTIVATION` en registreren `ACTIVE` via `registerOffer()`; **0 fouten**.
- Gerichte tests: `wave10t` **12/12**, `de1` **24/24**, `amazon_de1` **7/7**, 15 gerichte Amazon/DE/evidence-suites, `phase56b` (12/12) en `npm run test:gate` (7/7) groen. Geen nieuwe dependencies, geen Codex-review.

**Hervatting van de releases:**
- Eerste pass was onderbroken na 29 releases: 5 volledige releases overgeslagen, 24 gedeeltelijke releases opnieuw uitgevoerd. Daarbij waren 313 aanbiedingen al actief (75 in overgeslagen volledige releases + 238 als `ALREADY_ACTIVE` bevestigd in de hervatte gedeeltelijke releases).
- Tweede pass: alle 297 releases afgerond; `4.135` nieuwe activaties na de fix, totaal **4.448/4.448 ACTIVE**.
- Apply-som over alle 297 bestanden: `evaluated 4.448`, `activated 4.210` (inclusief 75 eerder geactiveerde in de 5 overgeslagen bestanden), `already_active 238`, `needs_evidence 0`, `rejected 0`; elk bestand is volledig (`activated + already_active == evaluated`).

---

## 4. Archiefherevaluatie, kandidaten en releases

Uit `output/wave10t/mass_activation_analysis.md` (peilmoment 12:51Z):

| Archiefstatus | Rijen |
| --- | ---: |
| `ALREADY_ACTIVE` | `2.644` |
| `READY_FOR_ACTIVATION` (ruw) | `4.794` |
| `NEEDS_EVIDENCE` | `1.530` |
| `REJECTED` | `55` |

Na uitsluiting van `338` eerdere eigenaarrelease-keys en `8` bewezen conflicten: **4.448 verse READY-rijen / 1.287 onderdelen**, geselecteerd in `297` releases van maximaal 15 (296 × 15 + 8). Alle kandidaten zijn geëvalueerd met de bestaande centrale engine; geen tweede affiliate-engine, geen versoepeling van Two-Gate, autorisatie, caps of kill-switches.

| Prioriteit | Commerciële categorie | Rijen | Onderdelen | Apply `ACTIVE` | Apply `ALREADY_ACTIVE` | Nieuwe onderdelen | Nieuw NL | Nieuw DE | Eerste Amazon-link |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | `FIRST_BUY_LINK` | `6` | `5` | `6` | `0` | `5` | `4` | `1` | `5` |
| 2 | `FIRST_DE_BUY` | `327` | `123` | `151` | `176` | `0` | `0` | `5` | `9` |
| 3 | `FIRST_NL_BUY` | `0` | `0` | `0` | `0` | `0` | `0` | `0` | `0` |
| 4 | `FIRST_AMAZON_LINK` | `24` | `14` | `12` | `12` | `0` | `0` | `0` | `14` |
| 5 | `PRIORITY_PART` | `184` | `41` | `134` | `50` | `0` | `0` | `0` | `0` |
| 6 | `EXTRA_OFFER` | `3.907` | `1.104` | `3.907` | `0` | `0` | `0` | `0` | `0` |
| **Totaal** | | **`4.448`** | **`1.287`** | **`4.210`** | **`238`** | **`5`** | **`4`** | **`6`** | **`28`** |

- Verdeling naar marktplaats: `amazon.nl` **2.177**, `amazon.de` **2.271**.
- Verdeling naar geselecteerde leveringsbasis (DE): `LOCAL_MARKETPLACE_DEFAULT` **4.429**, `ACTUAL_DELIVERY_EVIDENCE` **19**.
- **Toelichting op de gemeten eerste-DE-groei:** de analyse classificeerde 333 rijen / 128 onderdelen als `FIRST_GERMAN_BUY_OPPORTUNITY` op de analysestand van 12:51Z. Tussen die analyse en de productiebaseline van 13:11Z steeg het aantal DE-koopbare onderdelen al van `4.803` naar `5.064` (andere productie-updates). Daardoor waren de meeste van deze kandidaten bij de werkelijke activatie al DE-koopbaar; de gemeten netto groei is **+6 DE-koopbare onderdelen** (5 bestaande NL-only-onderdelen werden beide markten + 1 nieuw DE-only-onderdeel `42827900301`) en **+28 onderdelen met een eerste Amazon-link**.

---

## 5. Gemeten productiegroei

Peilmomenten: vóór `2026-12-27T13:11:44Z` (`buyable_before_apply.json`, `coverage_before_apply.json`), na `2026-12-27T14:29:54Z` (`buyable_after.json`, `coverage_after.json`), productiecommit `08d68647`.

| Metric | Vóór | Na | Delta |
| --- | ---: | ---: | ---: |
| ACTIVE-aanbiedingen totaal | `19.472` | `23.920` | **`+4.448`** |
| Amazon ACTIVE-aanbiedingen | `3.788` | `8.236` | **`+4.448`** |
| Waarvan `amazon.nl` | `1.638` | `3.815` | **`+2.177`** |
| Waarvan `amazon.de` | `2.150` | `4.421` | **`+2.271`** |
| eBay ACTIVE-aanbiedingen | `15.684` | `15.684` | `0` |
| Amazon overlay-aanbiedingen | `342` | `4.790` | **`+4.448`** |
| Amazon registry-aanbiedingen (bestand) | `3.579` | `3.579` | `0` |
| Onderdelen met Amazon-aanbieding | `2.266` | `2.294` | **`+28`** |
| Unieke koopbare onderdelen | `8.493` | `8.498` | **`+5`** |
| NL-koopbare onderdelen | `7.743` | `7.747` | **`+4`** |
| DE-koopbare onderdelen | `5.064` | `5.070` | **`+6`** |
| Beide markten | `4.314` | `4.319` | **`+5`** |
| Alleen NL | `3.429` | `3.428` | `-1` |
| Alleen DE | `750` | `751` | `+1` |
| Coverage store/publicatie/unie | `8.493 / 8.493 / 8.493` | `8.498 / 8.498 / 8.498` | discrepantie `0` |

- **0 verloren** koopbare onderdelen, NL-koopbare onderdelen, DE-koopbare onderdelen of onderdelen met Amazon-aanbieding.
- **5 nieuwe onderdelen:** `11484007100` (NL), `42410074100` (NL), `42827900301` (DE), `48117003401` (NL), `61517042130` (NL).
- **6 nieuwe DE-koopbare onderdelen:** bovenstaand `42827900301` plus 5 bestaande NL-only-onderdelen die beide markten werden (`63367036900`, `41401211605`, `42384300501`, `11224402201`, `11236401704`).
- **28 onderdelen** kregen voor het eerst een Amazon-link; **4** nieuwe NL-kooplinks en **1** nieuwe DE-kooplink.

---

## 6. Restvoorraad, wachtrij en productiecontrole

Wachtrijstand uit `/intern/amazon-continuous` (gegenereerd `2026-12-27T14:28:59Z`, laatste eigenaarrelease `WAVE10T-OWNER-RELEASE-2026-12-27-R297`):

| Status | Aantal |
| --- | ---: |
| `ACTIVE` | `4.790` |
| `ALREADY_ACTIVE` | `198` |
| `READY_FOR_ACTIVATION` | `4` |
| `NEEDS_EVIDENCE` | `1.155` |
| `DISCOVERED` | `2.863` |
| `REJECTED` | `17` |
| `SOURCE_UNAVAILABLE` | `0` |
| **Totaal** | **`9.027`** |

- **Resterende verse READY-voorraad uit de archiefanalyse: 0** — alle 4.448 verse READY-rijen zijn geactiveerd. De 4 resterende `READY_FOR_ACTIVATION`-rijen in de wachtrij vallen buiten deze releasevoorraad en zijn niet in deze golf geactiveerd.
- Overige archiefvoorraad blijft eerlijk geblokkeerd op bewijs: `1.530 NEEDS_EVIDENCE` en `55 REJECTED` (ruwe archiefstatus vóór selectie); `338` eerdere release-keys en `8` bewezen conflicten zijn niet opnieuw vrijgegeven.
- Consistentie: overlay op schijf `4.790`, geaccepteerd `4.790`, afgewezen `0`, dubbele sleutels `0`, runtime `4.790`; bestand/runtime ACTIVE totaal `8.236`, onderdrukt door runtime-gate `0`; publieke endpoints gebruiken dezelfde functie. `production_activation_allowed: false`, `paused: false`, `killed: false`.
- Paginasteekproef: `/de/ersatzteil/11224402201/` en `/de/ersatzteil/42827900301/` geven HTTP 200 met directe `amazon.de`-link en correcte DE-tag (`srihldecode00-21`); de pagina's bevatten `Lieferung ist damit nicht bestätigt` en geen positieve `Lieferung nach Deutschland bestätigt`-claim. `/onderdeelnummer/42827900301/` geeft HTTP 200.

---

## 7. eBay-dagrun 27-12 (afzonderlijk vastgelegd)

- Watchdog-run `52105204752` (schedule, 11:59:56Z) startte dual-market-run `52105277413` (workflow_dispatch 12:00:28Z, afgerond 12:19Z).
- Ledger `COMMERCIAL_RUN_COMPLETED`; **1.394** live calls; **105** nieuwe ACTIVE; **127** eerste DE-koopbare onderdelen; PR #557.
- Quotum `3.150/5.000` resterend, reserve `400` en batch `1.400` gerespecteerd; geen dubbele batch; geen wijziging aan eBay-regels of quota.

---

## 8. Beperkingen en open punten

- Live `amazon.nl`/`amazon.de`-browsercontrole kan een captcha/robotpagina geven (`SOURCE_UNAVAILABLE`); dat is niet omzeild. De Duitse ledgerbewijzen komen uit bestaande archiefwaarnemingen.
- Creators API blijft geblokkeerd door ontbrekende environment-configuratie (`MISSING_ENV`); niet geforceerd.
- De 4 resterende `READY_FOR_ACTIVATION`-rijen in de wachtrij zijn niet in deze golf meegenomen; nieuwe `NEEDS_EVIDENCE`-voorraad vereist aanvullend bewijs volgens de bestaande regels.
- Geen Codex-review uitgevoerd; geen nieuwe dependencies toegevoegd.

---

## 9. PR's, CI en bewijs

| Onderdeel | Bewijs |
| --- | --- |
| Beleid + voorbereiding + releases | PR #559, squash `4738520b347259dddc512ca63d1b00416c805a8e`, CI run `52112520095` 10/10 groen, productie live 13:11:35Z |
| Activatiefix | PR #560, head `f7d1fc0d`, CI run `52115481257` 10/10 groen, squash `08d68647d5d3ccfeebe2b3d6f5865b11b42a4b05`, productie live 13:34:41Z |
| Productie-apply | `output/wave10t/prod/apply_wave10t1.json`–`apply_wave10t297.json`, `wave10t_production_summary.json` |
| Peilingen & controle | `buyable_before_apply.json`, `coverage_before_apply.json`, `version_deployed.json`, `version_deployed_fix.json`, `buyable_after.json`, `coverage_after.json`, `version_after.json`, `intern_after.html`, `page_de_11224402201.html`, `page_de_42827900301.html` |
| Analyse | `output/wave10t/mass_activation_analysis.json` / `.md`, `output/wave10t/release_manifest.json` |
| Regressietests | `tests/wave10t_amazon_local_delivery.test.js` 12/12; gerichte suites + `test:gate` groen |
