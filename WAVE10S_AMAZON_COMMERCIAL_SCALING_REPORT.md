# Wave 10S — Amazon Commercial Scaling Report

**Datum:** 2026-12-27
**Branch:** `wave10s-commercial-scaling` (PR #555, CI 10/10 groen, squash `7df9b60b33ae97472433ca37de7c3f6169d16476`)
**Productie:** commit `7df9b60b` live sinds `2026-12-27T11:17:50Z` (`/api/version`, environment production, database connected/persistent, schema 4)
**Basis (vóór activaties, 11:08Z):** `19.217` ACTIVE (`15.592` eBay / `3.625` Amazon), `8.463` unieke koopbare onderdelen (`NL 7.742` / `DE 4.803` / beide `4.082`)
**Na Wave 10S (11:25Z):** `19.380` ACTIVE (`15.592` eBay / `3.788` Amazon), `8.463` unieke koopbare onderdelen (`NL 7.742` / `DE 4.803` / beide `4.082`)

---

## 1. Beleid definitief vastgelegd

Vastgelegd in `AGENTS.md` richtlijn 15 en `docs/AGENT_COORDINATION.md` §6.5:

- Een exacte, geloofwaardige vermelding van het STIHL-onderdeelnummer in de Amazon-**titel, omschrijving, bullets/kenmerken, technische specificaties of expliciete OEM-vervangingsreferenties** is geldige productidentificatie onder Route B als het producttype klopt, de compatibiliteit aannemelijk is en er geen tegenspraak is.
- Geen universele eis voor een aparte fabrikant-MPN, GTIN of een onafhankelijk document dat het ASIN noemt.
- Origineel en aftermarket blijven gescheiden: onbekend merk op een geldige Route B-vermelding wordt eerlijk `UNVERIFIED_AFTERMARKET`, nooit `GENUINE_STIHL`.
- Bewezen conflicten blijven geblokkeerd. Ontbrekend of ongedateerd bewijs is `NEEDS_EVIDENCE`, nooit `REJECTED`.
- Leveringsbewijs telt alleen uit een werkelijk waargenomen leveringstekst voor de bijbehorende postcodecontext (`1017AB` NL / `10115` DE). Een Duitse marktplaatsvermelding is **geen** Duits leveringsbewijs. NL- en DE-leveringsbewijs blijven strikt gescheiden.
- Bestaande ACTIVE-aanbiedingen blijven behouden. Geen nieuwe strengere activeringsvoorwaarden zonder eigenaarstoestemming. Geen tweede affiliate-engine; alles loopt via de bestaande centrale `evaluateAmazonCandidate()` en begrensde eigenaarreleases van maximaal 15 kandidaten.

---

## 2. Archiefherevaluatie en READY-sets 86 / 104

`scripts/wave10s_commercial_scaling.mjs` herbeoordeelt de volledige bewijsarchiefvoorraad (`9.023` gededupliceerde rijen op `part|marketplace|asin`) met de bestaande centrale engine en bestaand zelfde-ASIN-bewijsherstel (`enrichCandidate`), tegen de productiebasis.

| Status archief | Rijen |
| --- | ---: |
| `ALREADY_ACTIVE` (bestaande ACTIVE-aanbieding, uitgesloten) | `2.644` |
| `READY_FOR_ACTIVATION` (ruw) | `2.398` |
| `NEEDS_EVIDENCE` | `3.926` |
| `REJECTED` | `55` |

Na uitsluiting van `2.644` ALREADY_ACTIVE, `379` eerdere eigenaarrelease-keys en `5` bewezen conflicten (Nilfisk-deel + 4 rijconflicten):

| Commercial categorie | Verse READY-rijen | Verse READY-delen |
| --- | ---: | ---: |
| `NO_ANY_LINK` (geen enkele kooplink) | `0` | `0` |
| `NO_AMAZON` (geen Amazon-link) | `108` | `64` |
| `NO_DE` (geen DE-levering) | `152` | `63` |
| `NO_AMAZON_DE` (wel Amazon, geen `amazon.de`) | `55` | `36` |
| `HAS_AMAZON_DE` (extra aanbieding) | `1.941` | `866` |
| **Totaal vers READY** | **`2.256`** | **`1.029`** |

### READY-sets 86 en 104 (Wave 10R-referentie) gededupliceerd

| Set | Brondrijen | Lokaal READY | ALREADY_ACTIVE | NEEDS_EVIDENCE | REJECTED | Al in eerdere eigenaarrelease | Extra vers |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Fase 116 READY | `275` | `92` | `169` | `14` | `0` | `92` | `0` |
| Fase 121A READY | `318` | `104` | `197` | `17` | `0` | `104` | `0` |

De lokale registry bevat geen productie-overlay; de 6 extra lokale READY-rijen in de Fase 116-set zijn de Wave 10R-activaties van vandaag en staan al in eerdere eigenaarreleasebestanden. Van de 86 + 104 READY-rijen blijft daardoor **0** extra verse kandidatuur over; de sets zijn volledig gededupliceerd met de archief-REDY-voorraad en de activatiewachtrij.

### Bewezen conflicten (uitgesloten vóór release)

- `49505100301` / `B0HN7SMWL3`: titel noemt Nilfisk RE-serie i.p.v. STIHL (eerder bewezen conflict, Wave 10R).
- Vier rijconflicten uit de visuele titel-/producttypecontrole, niet vrijgegeven (part blijft `NEEDS_EVIDENCE`, geen bewezen STIHL-fout):
  - `41440300400` / `B075GHJH5J`: listing is een Bohrcraft DIN 371 M4 tapboor met toevallig hetzelfde nummer; catalogusdeel is een krukas.
  - `00006421206` / `B0GJTSM5CF`: listing noemt `.404 8T` velgkettingwiel; catalogus `00006421206` is `.404 7T`.
  - `11216402001` / `B0BLGVNQPQ`: listing noemt `7T` koppelingstrommel; catalogus `11216402001` is `.325 8T`.
  - `12066421301` / `B0HRJ8B959`: listing noemt `3/8 6T` kettingwiel; catalogus `12066421301` is `3/8 Picco 7T`.

---

## 3. Geselecteerde voorraad en begrensde eigenaarreleases

Prioriteitsvolgorde (eigenaar): (1) geen enkele kooplink, (2) geen Amazon-link, (3) geen DE-levering, (4) geen `amazon.de`-dekking, (5) extra aanbiedingen. Eén rij per uniek onderdeel, titelmatch en recentere waarneming eerst.

**Selectie:** `163` unieke prioriteitsonderdelen = `64` `NO_AMAZON` + `63` `NO_DE` + `36` `NO_AMAZON_DE`. Alle kandidaten zijn `amazon.de`-rijen uit `EVIDENCE_ARCHIVE` met `NL_CONFIRMED`-leveringstekst; geen kandidaat heeft DE-leveringsbewijs.

| Release | Approval ID | Kandidaten | Dry-run READY | Apply ACTIVE |
| --- | --- | ---: | ---: | ---: |
| `wave10s1` | `WAVE10S-OWNER-RELEASE-2026-12-27-R1` | `15` | `15` | `15` |
| `wave10s2` | `WAVE10S-OWNER-RELEASE-2026-12-27-R2` | `15` | `15` | `15` |
| `wave10s3` | `WAVE10S-OWNER-RELEASE-2026-12-27-R3` | `15` | `15` | `15` |
| `wave10s4` | `WAVE10S-OWNER-RELEASE-2026-12-27-R4` | `15` | `15` | `15` |
| `wave10s5` | `WAVE10S-OWNER-RELEASE-2026-12-27-R5` | `15` | `15` | `15` |
| `wave10s6` | `WAVE10S-OWNER-RELEASE-2026-12-27-R6` | `15` | `15` | `15` |
| `wave10s7` | `WAVE10S-OWNER-RELEASE-2026-12-27-R7` | `15` | `15` | `15` |
| `wave10s8` | `WAVE10S-OWNER-RELEASE-2026-12-27-R8` | `15` | `15` | `15` |
| `wave10s9` | `WAVE10S-OWNER-RELEASE-2026-12-27-R9` | `15` | `15` | `15` |
| `wave10s10` | `WAVE10S-OWNER-RELEASE-2026-12-27-R10` | `15` | `15` | `15` |
| `wave10s11` | `WAVE10S-OWNER-RELEASE-2026-12-27-R11` | `13` | `13` | `13` |
| **Totaal** | | **`163`** | **`163`** | **`163`** |

- Productie-dry-run per release: `163/163` `READY_FOR_ACTIVATION`, `0` `ALREADY_ACTIVE`, `0` `NEEDS_EVIDENCE`, `0` `REJECTED`.
- Productie-apply per release: **`163/163` ACTIVE**, `0` geblokkeerd.
- Elke release bevat maximaal `15` kandidaten en gebruikt de bestaande `activate-released`-route met approval-ID; geen wijziging aan engine, Two-Gate, registry of kill-switches.
- De admin-aanroepen liepen via de productie-Render-origin omdat de sandbox-DNS/Cloudflare-edge tijdens de batch intermittented faalde; `/api/version` bevestigde commit `7df9b60b` vóór de dry-runs.

---

## 4. Commerciële groei en onderscheid naar leveringsbewijs

| Metric | Vóór | Na | Delta |
| --- | ---: | ---: | ---: |
| ACTIVE-aanbiedingen totaal | `19.217` | `19.380` | **`+163`** |
| Amazon ACTIVE-aanbiedingen | `3.625` | `3.788` | **`+163`** |
| Waarvan `amazon.de`-marktplaats | `1.987` | `2.150` | **`+163`** |
| Waarvan `amazon.nl`-marktplaats | `1.638` | `1.638` | `0` |
| eBay ACTIVE-aanbiedingen | `15.592` | `15.592` | `0` |
| Amazon-overlay | `179` | `342` | `+163` |
| Registry-baseline | `3.579` | `3.579` | `0` |
| Onderdelen met Amazon-aanbieding | `2.202` | `2.266` | **`+64`** |
| Unieke koopbare onderdelen | `8.463` | `8.463` | `0` |
| NL-koopbare onderdelen | `7.742` | `7.742` | `0` |
| DE-koopbare onderdelen | `4.803` | `4.803` | `0` |
| Beide markten | `4.082` | `4.082` | `0` |

### Verplicht onderscheid

| Onderscheid | Aantal |
| --- | ---: |
| Nieuwe ACTIVE `amazon.de`-aanbiedingen | **`163`** |
| Nieuwe `amazon.de`-aanbiedingen met **bewezen DE-levering** (`10115` Berlijn) | **`0`** |
| Nieuwe `amazon.de`-aanbiedingen met **NL-levering** (`NL_CONFIRMED`) | **`163`** |
| Onderdelen met nieuwe `amazon.de`-marktplaatsdekking | **`123`** (waarvan `64` voor het eerst een Amazon-link) |
| Nieuwe unieke koopbare onderdelen | **`0`** — alle 163 onderdelen waren al koopbaar via eBay of `amazon.nl` |

- **Commercieel doel ≥100 nieuwe correcte Amazon-aanbiedingen:** gehaald met **163** nieuwe ACTIVE `amazon.de`-aanbiedingen, alle via de bestaande centrale engine en zonder versoepeling van bewijs- of veiligheidsvoorwaarden.
- Duitse marktplaats ≠ Duitse levering: alle 163 nieuwe aanbiedingen hebben uitsluitend NL-leveringsbewijs. Daarom is geen DE-levering geclaimd en is `DE 4.803` ongewijzigd.
- Bestaande voorraad behouden: `0` koopbare onderdelen verloren, `0` marktplaatsverliezen, `0` wijzigingen bij andere onderdelen; eBay `15.592` ongewijzigd.

### Paginacontrole (steekproef)

| Onderdeel | ASIN | NL-pagina | NL-pagina ASIN | DE-pagina | DE-pagina ASIN |
| --- | --- | ---: | ---: | ---: | ---: |
| `11247929110` (`NO_AMAZON`) | `B0HCV1Y5TP` | `200` | `11` | `200` | `0` |
| `11301400614` (`NO_AMAZON_DE`) | `B0GXXHS6L5` | `200` | `11` | `200` | `0` |
| `11210071043` (`NO_DE`) | `B0CJ57F252` | `200` | `11` | `200` | `0` |

NL-pagina's tonen de nieuwe directe `amazon.de`-kooplink met Duitse tag; DE-pagina's tonen de bestaande zoekfallback omdat DE-levering niet bewezen is.

---

## 5. Amazon.de-bronnen en DE-levering (`10115` Berlijn)

- **Live `amazon.de`-controle:** één gewone productpagina-aanvraag op 27-12 gaf HTTP 200 maar een captcha/robotpagina → vastgelegd als `SOURCE_UNAVAILABLE`. Geen CAPTCHA-omzeiling, geen proxyrotatie of bulk-extractie. Creators API blijft niet geconfigureerd (`MISSING_ENV`); SiteStripe-batch niet geconfigureerd.
- **Bestaande verse DE-waarnemingen hergebruikt:** de `1.685` bruikbare 10115-Berlijn-ASIN's uit de DE-ledgers (`amazon_de1`, `de10`, `de13`, `de14`) zijn in Wave 10R en Wave 10S tegen de archiefvoorraad gelegd. De 2 resterende treffers zijn in Wave 10R geactiveerd; er zijn **0** nieuwe DE-leveringsbewijzen voor de Wave 10S-voorraad.
- **Gevolg:** de 163 nieuwe `amazon.de`-aanbiedingen leveren NL (`NL_CONFIRMED`). Duits leveringsbewijs ontbreekt en is niet verzonnen. `amazon.de`-aanbiedingen met bewezen DE-levering: `0` nieuw.

---

## 6. eBay-dagrun 27 december

| Controle | Resultaat |
| --- | --- |
| Quotumvenster | `2026-12-27T08:00:00Z` |
| Vensteruitkomst | `null` (nog geen commerciële run geregistreerd om 11:25Z) |
| Laatste eBay-run | `2026-12-26T15:08:18Z` |
| Laatste geslaagde commerciële batch | run `51965766455`, `2026-12-26T15:26:17Z`: `1.396` calls, `111` nieuwe ACTIVE, `108` eerste DE-kooplinks |
| Geplande run 27-12 05:35Z (`Affiliate growth 109G`, run `52063596554`) | `plan-and-status` geslaagd; live batches **overgeslagen** (niet ingeschakeld), `0` calls |
| Dispatch-watchdog 05:26Z (run `52062680777`) | geslaagd; geen dubbele batch gedispatcht |
| Dubbele batch | **nee** |
| Wave 10S eBay-activiteit | `0` calls, `0` nieuwe eBay-aanbiedingen; eBay `15.592` ongewijzigd |
| Limieten | quotum `5.000` / reserve `400` / batch `1.400` ongewijzigd; SERIAL-4-rotatie en 12%-reserve ongewijzigd |

De geplande 08:30Z-run van 27-12 was om 11:25Z nog niet als commercieel vensterresultaat observeerbaar. Niet geforceerd; volgende runs volgen via de bestaande autonome workflow.

---

## 7. Tests en validatie

- `tests/wave10s_amazon_commercial_scaling.test.js`: **7/7 PASS** (categorieën, prioriteitsvolgorde, conflicten/prior-releases, selectie één rij per onderdeel, max 15 per release, release-schema geaccepteerd door `loadOwnerRelease`, fail-closed boven 15).
- Bestaande suite `tests/wave10r_amazon_matching_recovery.test.js`: **8/8 PASS**.
- `npm run test:gate`: **7/7 PASS**.
- `node --check scripts/wave10s_commercial_scaling.mjs` en `git diff --check`: groen.
- PR #555 CI: **10/10 groen** (`quality-gate`, 6× `node-contract-shard`, `node-contract-tests`, `trust-audit`, `browser-e2e`); squash `7df9b60b33ae97472433ca37de7c3f6169d16476`.
- Productie dry-run/apply: `output/wave10s/prod/dryrun_wave10s1..11.json`, `apply_wave10s1..11.json`, samenvatting `output/wave10s/prod/wave10s_production_summary.json`.
- Productie-snapshots: `output/wave10s/prod/buyable_before_wave10s.json`, `buyable_after_wave10s.json`, `coverage_before.json`, `coverage_after.json`, `intern_after_wave10s.json`.

## 8. Resterende blokkades en volgende stappen

- **Live `amazon.de`/`amazon.nl`-bron:** captcha/robotcontrole → `SOURCE_UNAVAILABLE`; Creators API en SiteStripe-batch niet geconfigureerd. Zonder geautoriseerde bron geen nieuwe live leveringswaarnemingen.
- **DE-leveringsbewijs:** alle nieuwe aanbiedingen zijn NL-levering. DE-koopbare onderdelen (`4.803`) en DE-leveringsdekking zijn niet gegroeid; daarvoor is een werkelijk waargenomen `10115`-leveringstekst nodig.
- **Restvoorraad:** `866` verse `HAS_AMAZON_DE`-delen zijn als extra aanbieding beschikbaar maar niet in deze prioriteitsreleases opgenomen; daarnaast `3.926` `NEEDS_EVIDENCE`-rijen (o.a. ontbrekende leveringstekst, onduidelijke kits/assemblies, meervoudige onderdeelnummers) en `55` `REJECTED`.
- **eBay-dagrun 27-12:** commercieel vensterresultaat nog niet observeerbaar; geen dubbele batch geforceerd.
