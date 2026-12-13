# Fase 113A — Amazon Continuous Engine: release en activatievoorbereiding

Datum: 13 december 2026
Repository: `gel2701/stihl-decoder`
Branch: `freebuff/d50de1e06504f788336a840e`
Basis: `main` @ `64203ab` (PR #358)

## 1. Wat is er gedaan

De bestaande Fase 113-engine is niet opnieuw gebouwd. Dezelfde bestanden,
poorten en registry zijn hergebruikt. Toegevoegd is alleen wat Fase 113A vraagt:

| Onderdeel | Bestand |
| --- | --- |
| Reproduceerbare kandidaatcontrole (READY en REJECTED) | `scripts/phase113a_review_candidates.mjs` |
| Preflight voor productie (opslag, lock, registry, overlay, beheer, scheduler) | `scripts/phase113a_preflight.mjs` |
| Test dat onbevoegde beheerverzoeken worden geweigerd | `tests/phase113a_amazon_continuous_admin.test.js` |
| Herclassificatie van ambigue afwijzingen | `src/affiliate/AmazonContinuousEngine.js` |
| Runrapport en bewijs | `output/phase113a/` |

De engine, wachtrij, bronlezers, worker-CLI, beheerroute en scheduler zijn
ongewijzigd gebleven, behalve de afwijsregels in §3.

## 2. De 64 READY-kandidaten

Gemeten met `node scripts/phase113a_review_candidates.mjs` over dezelfde 2.000
archiefkandidaten. De meting doet twee passen: de omstandigheden van de eerdere
batch en de echte registry.

| Meting | Uitkomst |
| --- | --- |
| Eerdere batch (fase 113), zelfde omstandigheden | 64 READY, 1.609 NEEDS_EVIDENCE, 327 REJECTED |
| Nu, zonder de ACTIVE-aanbiedingen in de werkset | 63 READY, 1.867 NEEDS_EVIDENCE, 70 REJECTED |
| Nu, tegen de gecommitte registry (3.579 records, 3.446 ACTIVE) | **17 READY** over **16 unieke onderdelen**, 697 ALREADY_ACTIVE, 1.229 NEEDS_EVIDENCE, 57 REJECTED |

De 64 van de eerdere batch vallen als volgt uiteen:

| Uitkomst | Aantal | Toelichting |
| --- | --- | --- |
| `ALREADY_ACTIVE` | 46 | Dezelfde onderdeel/marktplaats/ASIN-combinatie heeft al een ACTIVE-aanbieding. De eerdere meting zag die niet, omdat de registry zonder ACTIVE-aanbiedingen was geladen. |
| `READY_FOR_ACTIVATION` | 17 | Volledig activeerbaar: Gate 1 en Gate 2 groen, exact onderdeelnummer in de titel, verifieerbaar merk, leveringsbewijs en een onafhankelijke catalogus-URL. |
| `NEEDS_EVIDENCE` | 1 | Ingetrokken: de titel verkoopt een set (filter + brandstoffilter + bougie), geen enkel onderdeel. |

De reproduceerbare lijst van de 17 staat in
`output/phase113a/PHASE113A_READY_CANDIDATES.md` en in
`output/phase113a/phase113a_candidate_review.json`.

Per kandidaat is gecontroleerd: onderdeelnummer, ASIN, marktplaats, merk,
fysiek onderdeeltype, OEM of aftermarket, titel, bewijsbronnen,
`HistoricalMismatches`, GTIN, Two-Gate, affiliate-autorisatie, levering en de
bestaande ACTIVE-status.

## 3. De 327 REJECTED-kandidaten

Gemeten in dezelfde omstandigheden als de eerdere batch:

| Categorie | Aantal | Besluit |
| --- | --- | --- |
| Aantoonbaar verkeerd onderdeelnummer (`EXACT_PART_NUMBER_NOT_IN_TITLE`) | 53 | blijft `REJECTED` |
| Aantoonbaar verkeerd fysisch onderdeeltype (complete machine) | 17 | blijft `REJECTED` |
| Ambigue multipack of kit (meerdere onderdeelnummers, kit of samenstelling) | 95 | naar `NEEDS_EVIDENCE` |
| Ambigue multipack: meerdere onderdeelnummers in de titel | 160 | naar `NEEDS_EVIDENCE` |
| Verpakkingsconflict (multipack-omschrijving, `package_quantity` 1) | 2 | naar `NEEDS_EVIDENCE` |

- **Blijft REJECTED: 70.** Alleen aantoonbaar onjuiste matches.
- **Opnieuw bruikbaar: 257.**

De oorzaken zaten in de engine:

1. `MULTIPLE_PART_NUMBERS_IN_TITLE` gaf `REJECTED`. Meerdere nummers maken een
   match onduidelijk, niet onjuist. Nu `NEEDS_EVIDENCE` met reden
   `AMBIGUOUS_MULTIPLE_PART_NUMBERS`.
2. Een kit of samenstelling (`TUNE_UP_KIT`, `REPAIR_KIT`, `COMPLETE_ASSEMBLY`,
   `SERVICE_KIT`) gaf `REJECTED`. Nu `NEEDS_EVIDENCE` met reden
   `AMBIGUOUS_KIT_OR_ASSEMBLY:<klasse>`.
3. `PACKAGE_QUANTITY_MISMATCH` gaf via de poort `REJECTED`. Nu
   `NEEDS_EVIDENCE`.
4. Nieuw: een titel die het onderdeel met een tweede component combineert
   (bijv. "luchtfilter set met bougie") gaat naar `NEEDS_EVIDENCE` met reden
   `AMBIGUOUS_KIT_OR_ASSEMBLY:MULTI_COMPONENT_SET`.

Deze wijziging versoepelt geen enkele activatie: `NEEDS_EVIDENCE` komt nooit in
de ACTIVE-voorraad. De bestaande Two-Gate en `TwoGateVerifier.js` zijn niet
gewijzigd; de drie bestaande ACTIVE-records met een set-titel blijven ongewijzigd.

Heronderzoek zonder nieuwe informatie is begrensd: na vijf pogingen parkeert de
wachtrij de kandidaat tot de bewijsvingerafdruk verandert.

## 4. De persistente wachtrij

| Eis | Bewijs |
| --- | --- |
| Checkpoint na verwerking | Ja; één cyclus schrijft atomisch `amazon_continuous_queue.json` |
| Hervatten na herstart | Ja; de pilot startte tien keer een nieuw proces en ging door waar het stopte |
| Deduplicatie | Ja; 2.000 kandidaten, geen dubbele sleutel |
| Retries en exponentiële backoff | Ja; 15 min → 30 min → 1 u → 2 u, maximum 24 u |
| Daglimiet | Ja; `--daily-limit 10` stopte na tien verwerkingen met `DAILY_LIMIT_REACHED` |
| Prioritering | Ja; onderdelen zonder kooplink, GSC-modellen (MS 201, MS 261, MS 880, FS 90, MS 200) en volledig technisch bewijs eerst |
| Pauze en hervatten | Ja; getest via CLI en via de beheerroute |
| Kill-switch | Ja; `KILL_SWITCH_ACTIVE` stopt elke cyclus |
| Eén worker tegelijk | Ja; de tweede lock-aanvraag wordt geweigerd |
| Crashherstel | Ja; schrijven gebeurt via een tijdelijk bestand en een rename |
| Eindeloze retries | Nee; na vijf pogingen parkeren |
| Bestaande ACTIVE niet overschrijven | Ja; de engine schrijft nooit in de gecommitte registry en voegt alleen toe aan de overlay |

Opslagpad: `AFFILIATE_DATA_DIR`, anders `RENDER_DISK_PATH`, anders `/var/data`,
anders `data/`. Op Render is dat de bestaande persistente schijf. In deze
omgeving is dat pad getest met een expliciete map; de Render-schijf zelf kon
niet worden gecontroleerd (zie §8).

## 5. Beveiliging van de beheerfunctie

`GET/POST /intern/amazon-continuous` in `server.js`:

- gebruikt de bestaande beheersleutel (`INTERNAL_DASHBOARD_KEY`,
  `ADMIN_AUDIT_KEY` of `ADMIN_KEY`) met een timing-safe vergelijking;
- geeft 503 als er geen sleutel is geconfigureerd (fail closed);
- geeft 401 zonder sleutel of met een verkeerde sleutel;
- stuurt `X-Robots-Tag: noindex, nofollow` en `Cache-Control: no-store`;
- kent alleen `pause`, `resume`, `kill-on`, `kill-off` en `run-once`;
- noemt of logt geen geheimen;
- raakt geen eBay-register aan.

Bewijs: `tests/phase113a_amazon_continuous_admin.test.js`, 6 tests, alle groen.
Zonder sleutel 401, met verkeerde sleutel 401 (header en query), onbekende actie
400, zonder geconfigureerde sleutel 503, en de geslaagde acties schrijven op het
persistente pad.

## 6. Tests

| Check | Uitkomst |
| --- | --- |
| `tests/phase113_amazon_continuous_engine.test.js` | 18/18 pass |
| `tests/phase113a_amazon_continuous_admin.test.js` | 6/6 pass |
| `tests/amazon_sitestripe_intake.test.js` | 3/3 pass |
| `npm run test:gate` | pass |
| `node --check` op alle gewijzigde bestanden | pass |
| `git diff --check` | schoon |
| `node scripts/phase113a_preflight.mjs` | 8 van 9 pass; `admin_authentication` faalt lokaal omdat er geen beheersleutel in deze omgeving staat |

## 7. Lokale pilot

Tien cycli, elk in een nieuw proces, met `AFFILIATE_DATA_DIR` als opslag:

| Meetpunt | Uitkomst |
| --- | --- |
| Verwerkt | 10 van 10 |
| Per cyclus | precies 1 kandidaat |
| Uitkomst | 6 × `READY_FOR_ACTIVATION` (met `ACTIVATION_DISABLED_BY_POLICY`), 4 × `NEEDS_EVIDENCE` |
| Nieuwe ACTIVE | 0 |
| Overlay geschreven | Nee |
| Wachtrij na herstart | 2.000 items, 1.990 `DISCOVERED`, checkpoint `daily_processed=10` |
| Bronstatus | `EVIDENCE_ARCHIVE` READY; SiteStripe, Creators API, leveranciersfeed en bestaande links eerlijk `SOURCE_UNAVAILABLE` |
| Bestaande ACTIVE voor en na | 3.446 → 3.446 |

Dit is een lokale pilot, niet de productiepilot. Zie §8.

## 8. Wat niet is uitgevoerd en waarom

1. **Render-beheer.** De merge is automatisch gedeployed: productie meldt
   `commit: c267b59…` op `main`. De Render-integratie geeft echter `Unauthorized`
   op elke API-aanroep. Daardoor kon ik `AMAZON_CONTINUOUS_ENABLED=true` niet
   zetten en de scheduler niet starten. Ook is er in productie geen
   beheersleutel geconfigureerd: `/intern/amazon-continuous` geeft 503. De
   productiepilot is daarom niet uitgevoerd.
2. **Geen geautoriseerde discovery-bron.** Creators API-credentials,
   leveranciersfeed, SiteStripe-batch en bestaande-linkbestand ontbreken. Nieuwe
   ASIN's worden dus niet automatisch ontdekt. Dat wordt niet geclaimd.
3. **Geen productiecijfers na de pilot,** omdat de pilot niet in productie kon
   draaien.

De productie blijft veilig: `AMAZON_CONTINUOUS_ENABLED` staat niet aan,
automatische activatie staat uit, en de engine is zonder die variabele inert.

## 9. Verplicht meetpuntentabel

| Meetpunt | Resultaat |
|---|---|
| Fase 113-code gecommit | **Ja** — `f95a68e`, daarna de Fase 113A-commit op deze branch |
| PR-nummer | **#360** |
| PR gemerged | **Ja** — squash-merge op 13 december 2026 |
| Definitieve main-commit | **`c267b59af6ff617053f2a3ed6175167180e9cd66`** |
| GitHub CI | **Groen** op de merge-head `f58363c`: 6/6 contract-shards, `node-contract-tests`, `trust-audit` en `browser-e2e`. Een eerdere ronde faalde op `phase56p_mb_drive_expansion` (netwerkafhankelijke manual-cache met lege bytes); de herexecutie van die shard was groen. Aan de tests is niets verzwakt. |
| Render-deployment | **Gedeployed** — `/api/version` meldt `commit: c267b59…`, `branch: main`, `environment: production` |
| Worker productie actief | **Nee** — `AMAZON_CONTINUOUS_ENABLED` is niet gezet; de Render-API geeft `Unauthorized`, dus ik kon de variabele niet zetten |
| Automatische activatie | **Uit** — `AMAZON_CONTINUOUS_ACTIVATION_ENABLED` niet gezet |
| Persistente opslag getest | **Ja, lokaal** — schrijven, lezen, lock en herstart; Render-schijf niet bevestigd |
| Scheduler getest | **Nee in productie**; de cyclus zelf is tien keer via de CLI uitgevoerd |
| Productiepilot verwerkt | **0 in productie**; 10 lokaal |
| READY-kandidaten gecontroleerd | **64** |
| Volledig activeerbare kandidaten | **17** over 16 unieke onderdelen |
| REJECTED gecontroleerd | **327** |
| REJECTED naar NEEDS_EVIDENCE | **257** (hermeting: 261, inclusief 4 kandidaten die al NEEDS_EVIDENCE waren) |
| Bestaande ACTIVE vóór pilot | **3.446** |
| Bestaande ACTIVE na pilot | **3.446** |
| Checkpoint na herstart behouden | **Ja** |
| Onbevoegde beheerverzoeken geblokkeerd | **Ja** — 401 zonder of met verkeerde sleutel, 503 zonder configuratie |
| Nieuwe ACTIVE | **0** |
| Openstaande blokkades | Render-API niet geautoriseerd (variabelen en scheduler niet te zetten); geen beheersleutel in productie, dus `/intern/amazon-continuous` geeft 503; geen geautoriseerde live discovery-bron; productiepilot niet uitgevoerd |

## 10. Wat de eigenaar nu moet doen

1. De Render-integratie opnieuw koppelen, zodat de service en de variabelen
   bereikbaar zijn.
2. Na de merge in Render zetten: `AMAZON_CONTINUOUS_ENABLED=true` en
   `AMAZON_CONTINUOUS_INTERVAL_SECONDS=900`.
3. `AMAZON_CONTINUOUS_ACTIVATION_ENABLED` **uit** laten.
4. `node scripts/phase113a_preflight.mjs` in de serviceomgeving draaien en
   `/intern/amazon-continuous` met de beheersleutel controleren.
5. Pas na een expliciete goedkeuring automatische activatie aanzetten. De 17
   bewezen kandidaten wachten daarop.

## 11. Release

De release volgt `docs/RELEASE_MERGE_PROTOCOL.md`: featurebranch, gerichte
tests, één CI-ronde, squash-merge door de releasecoördinator.

- PR: <https://github.com/gel2701/stihl-decoder/pull/360>
- Head bij de groene CI: `5cff8c4f71ee49a15ed3d0df717143f3fb4e6509`
- Eerste CI-ronde: shard 3 faalde op `tests/phase56p_mb_drive_expansion.test.js`
  (`0478-111-9828-B must have non-trivial byte length`). Die suite haalt manuals
  van het netwerk; de cache kwam leeg terug. De suite is lokaal groen (41/41) en
  de herexecutie van shard 3 in CI was groen. Aan de tests is niets verzwakt.
- Squash-merge-SHA op `main`: `c267b59af6ff617053f2a3ed6175167180e9cd66`.
- Productie na de deploy: `/api/version` meldt dat commit `c267b59…` draait,
  `/intern/amazon-continuous` geeft 503 (geen beheersleutel),
  `/api/database-monitor/coverage.json` meldt 3.446 ACTIVE Amazon-aanbiedingen
  over 2.171 unieke onderdelen vóór en na de release.
- De Render-omgevingsvariabele `AMAZON_CONTINUOUS_ENABLED` kon niet worden gezet
  (zie §8).
