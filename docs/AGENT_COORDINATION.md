# AGENT_COORDINATION.md — centrale synchronisatie voor alle coding agents

**Status:** actief sinds 2026-12-14
**Eigenaar van dit bestand:** elke agent die op `main` werkt, samen. Er is geen aparte beheerder.
**Verplicht naast:** [`docs/RELEASE_MERGE_PROTOCOL.md`](./RELEASE_MERGE_PROTOCOL.md) (blijft ongewijzigd en gaat altijd voor op dit bestand).

## 1. Waarom dit bestand

Meerdere agents werken tegelijk op dezelfde repository en soms op hetzelfde onderwerp:
Amazon-matching, bewijsverrijking, de kennisbank en de eBay-engine. Zonder één gedeelde
waarheid ontstaan dubbele releases, tegenstrijdige regels en werk dat elkaar overschrijft.

Dit bestand is de enige plek waar staat:

- wie waaraan werkt;
- welke regels de eigenaar heeft goedgekeurd;
- wat de laatst gemeten commerciële stand is;
- wat er blokkeert en wie daarvan afhankelijk is.

Een agent leest dit bestand **vóór** hij begint en werkt het **bij** bij elke mijlpaal.

## 2. Actieve agents en verantwoordelijkheden

| Agent | Fase | Verantwoordelijkheid | Mag niet |
|---|---|---|---|
| **Agent 1** | Fase 116, Fase 117 | Amazon-matchingbeleid (`AmazonMatchingPolicy`), bewijsherstel uit bestaande ASIN-waarnemingen (`AmazonEvidenceRecovery`), controle van nieuwe kooplinks, Amazon-productieactivatie via eigenaarreleases | eBay-engine, kennisbankimport, Wave 10D/10E-bewijspakketten herschrijven |
| **Agent 2** | Wave 10D, Wave 10E, Wave 10F | Nieuwe productkandidaten, bewijsverrijking, private kennisbankverificatie, autonome eBay-engine, de dagruncontrole, de dispatch-watchdog en de Render-dispatcher | Centrale Amazon-matchingregels, `TwoGateVerifier`, eigenaarrelease-autorisaties, collectieve overlay-opschorting |
| **Toekomstige agents** | nader te bepalen | Registreren zich hieronder in §3 en §5 vóór de eerste commit | Werk van een andere agent overschrijven |

Een agent die werk van een ander nodig heeft, levert **data** aan (in het bestaande formaat) en
wijzigt niet de regels van de ander.

## 3. Lopende ontwikkelfases

| Fase | Agent | Status | Resultaat tot nu toe |
|---|---|---|---|
| **Fase 116** — Practical Matching Policy Restoration & Activation Recovery | Agent 1 | **afgerond en gemerged** | Route A/B/C hersteld, 275 Route B-kandidaten `READY`, 184 heropend, 99 geactiveerd, 19 begrensde eigenaarreleases |
| **Wave 10D** — Commercial Evidence Expansion | Agent 2 | **afgerond en gemerged** | 2.033 onderdelen met een tweede ASIN, 338 rijen wachten alleen op de ASIN-relatie, 211 GTIN's zonder conflict, kennisbank geverifieerd, eBay-crondefect gemeten |
| **Wave 10E** — Autonomous eBay Recovery & First Buy-Link Growth | Agent 2 | **afgerond en gemerged** | Dispatch-watchdog voor de dagrun (B8), 10.935 onderdelen zonder kooplink gemeten, querylijst van 13.824 onderdelen, 267 bewijsrijen aan Agent 1, 7,52 calls per eerste kooplink gemeten; releases PR #403 en #407 |
| **Wave 10F** — Production Dispatcher Acceptance & Commercial Growth | Agent 2 | **afgerond en gemerged; productieactivering open** | Dispatcher normaliseert REST- en CLI-runs, gebruikt het dagrun-ledger als leidende bron met begrensde herstelpogingen zonder API-calls, legt elke dispatchpoging vóór de POST vast, faalt dicht bij timeouts en 401/403/429/5xx/ongeldige respons; Database Monitor toont de dispatcher; groeimeting vernieuwd; productie toont `DISABLED (DISPATCHER_DISABLED)` |
| **Fase 117** — Amazon Evidence Recovery & First Buy-Link Expansion | Agent 1 | **bezig** | 9.023 kandidaten opnieuw gemeten met bewijsaanvulling uit dezelfde ASIN: 318 `READY` (waarvan 44 nieuw, 1 strenger afgekeurd), 1.014 merken en 269 leveringsfeiten aangevuld, alle 99 Fase 116-kooplinks live gecontroleerd (99 in orde), 22 begrensde releases klaar |

## 4. Actuele branches en PR's

Peildatum: **2026-12-15 03:20Z**, `main` = `21ac0725b87d7cea2e47e86e767f9e8b7fedd36d`. Agent 1 heeft na Wave 10E-release #403 Fase 117 (#405, #406, #408) en Fase 118 (#409, #410, #412, #413) gemerged; de rijen van Agent 1 hieronder blijven ongewijzigd en zijn in de wijzigingslog van §12 terug te vinden.

| Agent | Branch | PR | Squash-merge op `main` | Status |
|---|---|---|---|---|
| Agent 1 | `freebuff/phase116-practical-matching` | #397 (beleid) | `fdeecec3bd209a71566c0064a436839e717bb935` | gemerged, CI groen |
| Agent 1 | idem | #400 (rapport) | `3f25d7d0b54a7dbaa9d1785d4f76079e26a0d4c2` | gemerged |
| Agent 2 | `freebuff/3bf727302c64121fb383f69f` | #396 (bewijsuitbreiding) | `d73ad9c04d4efd17c8bf351b74ad0a0fe4337562` | gemerged, CI groen (11 checks) |
| Agent 2 | idem | #398 (rapport) | `634a97cae3099bfb52b1bee30ba4eb502775a635` | gemerged |
| Agent 2 | idem | #399 (releasegegevens) | `d13063d42a4db97d1b29adb6a65b79671672c87a` | gemerged |
| Agent 2 | idem | #401 (dit coördinatiebestand) | `50b9cbb7dab01974a33052007db172a4af5d8ee3` | gemerged, CI groen, productie gevalideerd |
| Agent 2 | idem | #402 (registratie van de merge) | `a767b8c25133e3ea5048add3c7a382393f1575b6` | gemerged; hier geregistreerd zonder extra registratie-PR |
| Agent 2 | idem | #403 (watchdog, groeimeting, bewijslevering) | `57a65ed37a973dbd7ee42de5ea14e0c112354a01` | gemerged, productie gevalideerd |
| Agent 2 | idem | #407 (Render-dispatcher en rapport) | `66ef27ed8e1570a9acc20311f45b1e6a4ee2af21` | gemerged, productie gevalideerd |
| Agent 2 | idem | #411 (Wave 10F: dispatcheracceptatie, ledger, monitoring, groeimeting) | `21ac0725b87d7cea2e47e86e767f9e8b7fedd36d` | gemerged, CI groen (10 checks), productie gevalideerd |

Er staat geen open PR van Agent 1 of Agent 2 open. Automatiseringsbranches
(`automation/dual-market-*`, `automation/de-evidence-refresh`, `automation/affiliate-growth`)
worden door workflows gemaakt en vallen buiten de agentcoördinatie; een agent merget die alleen
via het releaseprotocol.

## 5. Bestanden per agent

Een agent wijzigt alleen bestanden in zijn eigen kolom. Een bestand in de kolom "gedeeld"
wijzigt hij alleen met een aantekening in §12.

| Agent 1 (Fase 116) | Agent 2 (Wave 10D) | Gedeeld (alleen met registratie) |
|---|---|---|
| `src/affiliate/AmazonMatchingPolicy.js` | `src/affiliate/AmazonEvidenceExpansion.js` | `AGENTS.md` |
| `src/affiliate/TwoGateVerifier.js` | `scripts/wave10d_commercial_evidence_expansion.mjs` | `docs/AGENT_COORDINATION.md` |
| `src/affiliate/AmazonContinuousEngine.js` | `tests/wave10d_commercial_evidence_expansion.test.js` | `docs/RELEASE_MERGE_PROTOCOL.md` |
| `src/affiliate/VerifiedOfferRegistry.js` | `.github/workflows/wave10d-knowledge-verification.yml` | `data/affiliate/ebay_offers.json` |
| `src/affiliate/AmazonOverlayEvidencePolicy.js` | `output/wave10d/**` | `output/phase*/coverage_*.json` |
| `data/affiliate/amazon_owner_release_116a*.json` | `output/wave8i/wave10d_knowledge_verification.json` | `src/affiliate/AmazonContinuousSources.js` |
| `scripts/phase116_*.mjs` | `scripts/wave10d_*.mjs` | `src/affiliate/AmazonActiveOfferSet.js` |
| `tests/phase116_amazon_practical_matching.test.js` | `WAVE10D_COMMERCIAL_EVIDENCE_EXPANSION_REPORT.md` | `render.yaml`, `server.js`, routes |
| `src/affiliate/AmazonEvidenceRecovery.js` (117) | | |
| `scripts/phase117_*.mjs`, `tests/phase117_evidence_recovery.test.js` (117) | | |
| `data/affiliate/amazon_owner_release_117a*.json` (117) | | |

## 6. Goedgekeurde beleidsbesluiten (eigenaar)

Deze besluiten zijn bindend. Een agent die ze wil wijzigen, meldt dat eerst in §12 en wacht op
de eigenaar. De volledige uitwerking staat in `AGENTS.md` richtlijn 12 en in
`PHASE116_AMAZON_PRACTICAL_MATCHING_RESTORATION_REPORT.md`.

### 6.1 Amazon Compatibility First

- **Productidentiteit en compatibiliteit gaan vóór bewijsadministratie.** Een onafhankelijk
  document dat het ASIN letterlijk noemt is **geen** universele activeringsvoorwaarde meer.
- **Route A — `INDEPENDENT_ASIN_VERIFIED`:** een onafhankelijke, betrouwbare bron noemt het
  ASIN, het merk of de fabrikant, het MPN of een bewezen equivalent, en het fysieke
  producttype. Vereist `independent_evidence_scope: "ASIN_PART_RELATION"` en een vastgelegde
  waarnemingsdatum.
- **Route B — `AMAZON_LISTING_COMPATIBLE`:** een controleerbare, gedateerde Amazon-vermelding
  levert het ASIN-gebonden productbewijs. Vereist: ASIN uit die vermelding, bewaarde
  productinformatie aan dat ASIN gekoppeld, exact canoniek STIHL-onderdeelnummer (of bewezen
  equivalent) genoemd, fysiek producttype correct en genoemd, merk en fabrikant
  geclassificeerd, OEM en aftermarket gescheiden, geen bekende tegenspraak, kit/multipack
  herkend, bron- en waarnemingsdatum vastgelegd, markt- en affiliatevoorwaarden gerespecteerd.
  Een catalogus op onderdeelniveau mag de technische identiteit ondersteunen; die hoeft het
  ASIN niet te noemen. Een marktplaatslink bewijst zichzelf nooit door alleen te bestaan.
- **Route C — `NEEDS_EVIDENCE`:** ontbrekend of ongedateerd bewijs, onbekend producttype,
  onleesbare titel, alleen een modelvermelding, onduidelijke kit of multipack, onverifieerbaar
  merk, niet afleidbare ASIN-identiteit, ontbrekend leveringsbewijs of tegenstrijdig bewijs.
  Ontbrekend bewijs is **nooit** een bewezen productfout.

### 6.2 Activation First

- **Bewijs aanvullen in plaats van kandidaten afschrijven.** Een ontbrekend GTIN, een ontbrekend
  ASIN-bewijs of een ontbrekend onderdeelnummer in de titel is geen zelfstandige reden voor
  `REJECTED`.
- **`REJECTED` alleen bij aantoonbare fouten:** een ander incompatibel onderdeel, een verkeerd
  producttype, tegenstrijdige technische gegevens, bewezen ongeschiktheid of een vastgelegd
  historisch conflict.
- **Een eerder afgewezen ASIN maakt het STIHL-onderdeel niet ongeschikt.** Zoek een alternatief
  ASIN en behoud de werkvoorraad per canoniek onderdeel.
- **Activeren via de bestaande geautoriseerde route**, met maximaal **15 kandidaten per
  eigenaarrelease**, na preflight en met de bestaande autorisatie.

### 6.3 Wat nooit wijzigt

Two-Gate-verificatie, canonieke onderdeelnummers, fysieke productidentiteit, technische
compatibiliteit, `HistoricalMismatches`, OEM/aftermarketclassificatie, GTIN-validatie,
markt- en leveringsvoorwaarden, affiliate-autorisatie, kill-switches, de bestaande
productielimieten en de scheiding tussen NL- en DE-leveringsbewijs.

### 6.4 Overige vaste besluiten

- **Geen verzonnen bewijs.** Een verzameld feit is `UNVERIFIED_SOURCE_FACT`; alleen
  documentaire corroboratie uit een onafhankelijke bron telt. Een ontbrekende datum wordt nooit
  de datum van vandaag.
- **Geen collectieve overlay-opschorting.** Per aanbieding een besluit; onvoldoende bewijs
  schort alleen die kooplink op en houdt de kandidaat.
- **Geen tweede affiliate-engine.** Kennisbankfeiten voeden `ProductIdentityIndex`,
  `OfferEvidenceMatcher` en Two-Gate beslissen.
- **Geen Codex Review.** Release via CI en het releaseprotocol.
- **Geen sleutelwaarden** in chat, code of repository.

## 7. Laatste commerciële resultaten

Live gemeten via `/api/database-monitor/coverage.json`, **2026-12-15 03:19Z**, productiecommit `21ac072`.

| Meetpunt | Waarde | Toe te schrijven aan |
|---|---:|---|
| Amazon ACTIVE | **3.596** | 3.574 na Wave 10E; **+22 door Agent 1** (+21 Fase 117, +1 Fase 118; alle `amazon.de`) |
| waarvan `amazon.nl` / `amazon.de` | 1.638 / 1.958 | Agent 1: +0 NL, +22 DE |
| Runtime-overlay | 150 aanbiedingen, 0 afgekeurd | Agent 1: 22 geactiveerd via eigenaarreleases |
| eBay ACTIVE | **13.650** | geen nieuwe publicatie; geen reguliere dagrun |
| Unieke koopbare onderdelen NL | **7.546** | Agent 1: +1 (Fase 117) |
| Unieke koopbare onderdelen DE | **3.755** | ongewijzigd |
| Nieuwe publicaties door Agent 2 | **0** | Wave 10F activeert niet; levert de dispatcher en de meting |
| Render-dispatcher | **DISABLED** (`DISPATCHER_DISABLED`) | `EBAY_DAILY_DISPATCH_ENABLED` staat niet op `true` op Render; tokenstand niet zichtbaar zolang de vlag uit staat |

Bewijsstand die Agent 2 heeft gemeten (archief, 9.023 rijen): 2.033 onderdelen met meer dan één
ASIN, 72 met een afgewezen én een alternatief ASIN, 338 rijen die alleen op de ASIN-relatie
wachten, 211 GTIN's met 0 conflicten en 23 NL/DE-verbindingen, en een waargenomen
fabrikantnummer in slechts 7 rijen.

Kennisbank (run `49409200743`, 0 eBay-calls): `READY`, 16 manifestbestanden, 4.749 records,
**151 OEM-nummers**, **302 modelrelaties**, **0 GTIN's**.

## 8. Openstaande blokkades

| # | Blokkade | Gevolg | Eigenaar van de oplossing |
|---|---|---|---|
| B1 | Geen Amazon Creators API-referenties | geen nieuwe ASIN's uit zoekopdrachten | eigenaar (dashboard + Render-env) |
| B2 | Geen SiteStripe-batchbestand | geen handmatig ASIN-bewijs per productlink | eigenaar |
| B3 | Geen leveranciersfeed | geen MPN/GTIN uit leveranciersdocumentatie | eigenaar |
| B4 | Geen beheerstoegang tot Render (`/var/data`, `/intern/amazon-continuous` geeft 401) | geen productiemutatie van wachtrij of overlay; dagrun-ledger onleesbaar | eigenaar (beheer-token) |
| B5 | Waargenomen fabrikantnummer in 7 van 9.023 rijen | tweede bewijsgat na de ASIN-relatie | Agent 2, met B3 |
| B6 | Geen GTIN in enige onafhankelijke bron of in de kennisbank | GTIN-keten blijft gesloten | Agent 2, met B1/B3 |
| B7 | 4.911 `BRAND_NOT_VERIFIABLE` + 1.628 `MISSING_BRAND` | grootste restblokkade in de werkvoorraad | Agent 2 (merkbewijs), Agent 1 (route) |
| B8 | eBay-cron start nooit: 0 runs met `event: schedule`, 11 handmatige runs. Gemeten oorzaak: GitHub's cron loopt in deze repository uren uit (`gsc-weekly` cron 05:00Z startte 16:43Z en 22:04Z; `de-evidence-refresh` cron 04:20Z startte 19:15Z en 21:09Z) en leverde voor de dagrun niets op. Een nieuwe cron (watchdog, 01:00Z en 01:30Z) bleef ook leeg. Wave 10F heeft de dispatcher gecorrigeerd (REST/CLI-normalisatie, ledger leidend, herstel zonder API-calls, foutafhandeling) | geen reguliere dagrun tot de productieactivering | **Agent 2: dispatch-watchdog + Render-dispatcher** (`.github/workflows/ebay-daily-dispatch.yml`, `src/affiliate/EbayDailyDispatcher.js`). De Render-dispatcher is actief zodra de eigenaar `EBAY_DAILY_DISPATCH_ENABLED=true` en `EBAY_DAILY_DISPATCH_TOKEN` zet; de monitor toont de stand |
| B10 | Productieactivering van de Render-dispatcher ontbreekt: productie 03:19Z meldt `enabled: false`, `disabled_reason: DISPATCHER_DISABLED` | zonder `EBAY_DAILY_DISPATCH_ENABLED=true` en `EBAY_DAILY_DISPATCH_TOKEN` start er geen autonome dispatch; de monitor toont DISABLED en de reden | eigenaar (Render-env), daarna Agent 2 (bewijs van de keten) |
| B9 | 6 kandidaten met verlopen DE-leveringsbewijs | blijven kandidaat, activeren niet | Agent 1 (verse waarneming) |

## 9. Afhankelijkheden tussen werkzaamheden

| Afhankelijkheid | Van | Naar | Status |
|---|---|---|---|
| Route B-meting en -activering | Agent 1 | goedgekeurd beleid (eigenaar) | vervuld: beleid gemerged |
| Herbeoordeling van de 338 ASIN-relation-rijen | Agent 1 | bewijspakket van Agent 2 (`output/wave10d/wave10d_candidate_delivery.json`) | **open**: pakket is geleverd, herbeoordeling nog niet gedaan |
| Nieuwe Amazon-kandidaten | Agent 2 | Creators API of leveranciersfeed (B1/B3) | geblokkeerd |
| Kennisbankfeiten in de matchingketen | Agent 2 | `ProductIdentityIndex` van Agent 1 | klaar: import is `UNVERIFIED_SOURCE_FACT`, geen activatie |
| eBay- en Amazon-dekking voor NL/DE-doelen | beide | elkaars publicaties | geen overlap: eBay groeit alleen via de dagrun |
| Release-volgorde | beide | `docs/RELEASE_MERGE_PROTOCOL.md` | actief; één coördinator tegelijk |

## 10. Volgende geplande werkzaamheden

| Wanneer | Wat | Agent |
|---|---|---|
| **15-12-2026 08:30Z** | eerste controle van de Render-dispatcher in productie: monitorstand, dispatch, preflight, API-verbruik < 5.000, automatische PR, CI, auto-merge, live kooplinks | Agent 2 |
| **15-12-2026, eigenaar** | `EBAY_DAILY_DISPATCH_ENABLED=true` en `EBAY_DAILY_DISPATCH_TOKEN` (GitHub-token met `actions: write`) zetten op Render; productie 03:19Z toont nog `DISABLED (DISPATCHER_DISABLED)`. Daarna toont de monitor ENABLED en start de dagrun zonder GitHub's cron | eigenaar |
| 15-12-2026 | eerste geplande dispatch-watchdog-run waarnemen en registreren | Agent 2 |
| 15-12-2026 | querylijst `output/wave10e/wave10e_first_buy_part_queue.json` als eerste DE-gap-order in de dagrun bevestigen | Agent 2 |
| 15-12-2026 | 338 ASIN-relation-rijen herbeoordelen met Route B; daarna eigenaarrelease van max. 15 | Agent 1 |
| 15-12-2026 | 6 kandidaten met verlopen leveringsbewijs opnieuw waarnemen | Agent 1 |
| deze week | Creators API/SiteStripe/leveranciersfeed aanleveren (B1–B3) | eigenaar |
| deze week | MPN- en merkgat verkleinen binnen de bestaande bronnen (B5, B7) | Agent 2 |
| na B8 | oorzaak van de niet-startende eBay-cron vaststellen en de dagrun werkend krijgen | eigenaar of Agent 2 |

## 11. Procedure voor iedere agent

1. **Lees** dit bestand en `docs/RELEASE_MERGE_PROTOCOL.md` vóór de eerste regel code.
2. **Registreer** jezelf in §2 en §3 met fase, branch en verantwoordelijkheid.
3. **Controleer** §5 op bestandsconflicten. Staat jouw bestand bij een ander, los het eerst
   gezamenlijk op en leg de uitkomst vast in §12.
4. **Respecteer** §6. Een afwijkende interpretatie wordt eerst in §12 gemeld en beslecht.
5. **Werk bij** bij elke mijlpaal: meting, merge, blocker.
6. **Registreer na de merge** het PR-nummer, de squash-SHA, de productiecommit en de gemeten
   productiestand.
7. **Overschrijf nooit** werk van een andere agent. Lever data aan in het bestaande formaat.
8. **Los tegenstrijdige interpretaties samen op** vóór je codeert; nooit stilzwijgend.

## 12. Wijzigingslog

| Datum (UTC) | Agent | Wijziging | Bewijs |
|---|---|---|---|
| 2026-12-15 03:20 | Agent 2 (Wave 10F) | Release #411 gemerged (squash `21ac072`); productie gevalideerd om 03:19Z (`/api/version` = `21ac072`, monitor HTTP 200 met dispatcherblok). Productieconfiguratie: `dispatcher.enabled: false`, `disabled_reason: DISPATCHER_DISABLED`; dus geen autonome dispatch en geen nieuwe eBay-kooplink in deze wave. Productie: Amazon 3.596 (NL 1.638 / DE 1.958), eBay 13.650, NL 7.546, DE 3.755, overlay 150 | PR #411, `WAVE10F_DISPATCHER_ACCEPTANCE_REPORT.md` |
| 2026-12-15 02:35 | Agent 2 (Wave 10F) | Dispatcher gecorrigeerd: centrale normalisatie van GitHub REST- en CLI-runs, dagrun-ledger leidend (audit, overgeslagen, mislukt vóór/na API-verbruik, publicatie open, artefactherstel), begrensde herstelpogingen zonder API-calls, dispatchpoging vóór de POST gepersisteerd, timeouts en 401/403/429/5xx/ongeldige respons falen dicht; Database Monitor toont de dispatcher; groeimeting vernieuwd (10.934 zonder kooplink, 2.888 zonder DE, 1.452 GSC-gatonderdelen); productieactivering wacht op de eigenaar | `WAVE10F_DISPATCHER_ACCEPTANCE_REPORT.md` |
| 2026-12-15 01:55 | Agent 2 (Wave 10E) | Gemeten dat GitHub's cron in deze repository uren uitloopt (`gsc-weekly` 05:00Z → 16:43Z/22:04Z, `de-evidence-refresh` 04:20Z → 19:15Z/21:09Z) en dat een nieuwe cron evenmin start (watchdog 01:00Z/01:30Z leeg). Render-dispatcher toegevoegd die dezelfde geteste beslissing elk half uur in de bestaande webservice draait; uit tot de eigenaar twee variabelen zet. Watchdog-beslissing bewezen in run `49434936230` (`WINDOW_ALREADY_HAS_RUN`, geen dispatch) | PR #407, `WAVE10E_AUTONOMOUS_EBAY_GROWTH_REPORT.md` |
| 2026-12-15 00:58 | Agent 2 (Wave 10E) | eBay-dagrun weer autonoom: dispatch-watchdog met eigen cron, B8 herzien, 10.935 onderdelen zonder kooplink gemeten, querylijst + 267 bewijsrijen geleverd, sortering van de DE-gap-query op de gemeten eerste-koopvolgorde | Wave 10E-release, `WAVE10E_AUTONOMOUS_EBAY_GROWTH_REPORT.md` |
| 2026-12-15 00:45 | Agent 1 (Fase 117) | Bewijsherstel uit bestaande ASIN-waarnemingen toegevoegd (`AmazonEvidenceRecovery`); 9.023 kandidaten opnieuw gemeten: 318 `READY` (44 nieuw), 702 kandidaten met tegenstrijdig onderdeelnummer blijven geblokkeerd; alle 99 Fase 116-kooplinks live gecontroleerd; 22 releases van max. 15 klaar | meting `output/phase117/phase117_evidence_recovery.json`, `output/phase117/link_verification.json` |
| 2026-12-14 23:29 | Agent 2 (Wave 10D) | Coördinatiebestand en richtlijn 14 in `AGENTS.md` gemerged; productiecommit `50b9cbb`; productiestand ongewijzigd (3.574 / 13.650 / 7.545 / 3.755, overlay 128, 0 afgekeurd) | PR #401, deploy 23:28Z |
| 2026-12-14 23:20 | Agent 2 (Wave 10D) | Bestand aangemaakt; Agent 1 en Agent 2, fasen, branches, bestandseigendom, beleid, resultaten, blokkades en afhankelijkheden vastgelegd | `main` = `d13063d`, PR #396/#398/#399 |
| 2026-12-14 22:52 | Agent 1 (Fase 116) | Route A/B/C hersteld, 275 `READY`, 99 geactiveerd, 19 releases | PR #397 `fdeecec`, PR #400 `3f25d7d` |

| 2026-12-15 02:22 | Agent 1 (Fase 118) | Koopknopuitbreiding: alle distinct ACTIVE Amazon-aanbiedingen per marktplaats bereiken de pagina; `consolidateOffersForDisplay` splitst primaire knoppen en compacte alternatieven (`alternative_offers`, `alternative_label`, `suppressed_duplicate_offers`); alternatieven in quick-buy (max. 3 + anker) en als kaart; identieke kopieën/ASIN-duplicaten onderdrukt | branch `freebuff/phase118`, `tests/phase118_amazon_buy_options.test.js` |
| 2026-12-15 03:05 | Agent 1 (Fase 118) | Koopknopuitbreiding live: 689 alternatieve links op 678 pagina's gemeten (3 NL / 686 DE) + 2 overlay-only = 691 extra directe kooplinks; 678/678 pagina's zonder problemen; 34/34 opgeschorte registeroffers verborgen; 5 opgeschorte overlayaanbiedingen 0 heropend; archiefhertoetsing 9.023 kandidaten -> 16 met nieuw bewijs, 1 nieuw READY (`30030005217`/`B00977L5N8`/DE) -> release `118a1` geactiveerd; ACTIVE 3.596 (NL 1.638 / DE 1.958), unieke koopbare onderdelen 7.546, geen nieuwe eerste koopmogelijkheden | PR #412 (`203ace4`), PR #413 (rapport), `PHASE118_AMAZON_BUY_OPTIONS_COVERAGE_REPORT.md`, `output/phase118/phase118_results.json` |
Een nieuwe regel wordt **onderaan** toegevoegd. Bestaande regels worden niet herschreven, ook
niet als ze verouderd zijn; een correctie is een nieuwe regel met datum.
