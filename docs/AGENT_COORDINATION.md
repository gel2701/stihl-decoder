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
| **Agent 1** | Fase 116–121 | Amazon-matchingbeleid (`AmazonMatchingPolicy`), bewijsherstel uit bestaande ASIN-waarnemingen (`AmazonEvidenceRecovery`), hermeting van ASIN-relatiekandidaten onder Route B (`AsinRelationReassessment`), controle van nieuwe kooplinks, Amazon-productieactivatie via eigenaarreleases | eBay-engine, kennisbankimport, Wave 10D/10E-bewijspakketten herschrijven |
| **Agent 2** | Wave 10D, Wave 10E, Wave 10F, Wave 10G, Wave 10H | Nieuwe productkandidaten, bewijsverrijking, private kennisbankverificatie, autonome eBay-engine, de dagruncontrole, de dispatch-watchdog, de Render-dispatcher en dynamische commerciële zoekwachtrijen; productie-first wachtrijen met NL/DE-leveringsdekking, quotumveiligheid, zoekhistorie en gemeten routeopbrengst | Centrale Amazon-matchingregels, `TwoGateVerifier`, eigenaarrelease-autorisaties, collectieve overlay-opschorting |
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
| **Wave 10G** — Autonome commerciële groei en optimale quotumbenutting | Agent 2 | **afgerond en gemerged** | Ledger gerepareerd (206/200/200 calls i.p.v. 0); trigger run `49762441046` bewezen als GitHub-watchdog; watchdog/dispatcher falen dicht en reconciliëren vóór herkansing; 5 dynamische wachtrijen (12.970 / 0 / 1.498 / 1.132 / 3.755) met GSC/onderhoud/reparatieprioriteit, volledige sortering vóór de 5.000-kap en zoekopdrachten in NL én DE voor `NO_BUY_LINK`; productie-first admission via live buyable-snapshot; begrotingsherverdeling naar 1.400 calls; 267 kandidaten aan Agent 1; geen nieuwe live batch in verwerkt venster; release PR #419, squash `2c51911` |
| **Wave 10H** — Live Commercial Acceleration | Agent 2 | **afgerond en gemerged; live run 17-12 08:30Z pending** | Productiesnapshot vóór wachtrijopbouw; nieuw leveringsveld `delivery_markets_by_part` voor NL/DE inclusief cross-border; onbekend quotum geeft `QUOTA_UNKNOWN` met budget 0; verbruik telt `search + get_item + get_items`; limiet 5.000/reserve 400/batch 1.400 behouden; prioriteit eerste directe link → eerste NL/DE-link → GSC → onderhoud/reparatie → extra aanbiedingen; zoekhistorie/cooldown/fairness; gemeten routegewichten met exploratievloer; 500 nieuwe Amazon-kandidaten (199 READY / 301 NEEDS; 98 NL / 402 DE; 294 onderdelen; 325 met alternatieve ASIN's) buiten de oude 267; geen nieuwe live batch, live groei nog onbewezen |
| **Fase 120** — Search Demand to Direct Buy Links | Agent 1 | **afgerond en gemerged; productie gevalideerd** | Historische klikken 2.878: 82 direct, 2.796 dynamische zoeklink, 0 niet-classificeerbaar; GSC A/B/C (A 14 onderdelen/2 zonder kooplink, B 3 gekoppeld/0 zonder kooplink, C 1.687 onderdelen zonder kooplink in 63 families, alleen context); werkvoorraad 250 (A 2/B 0/C 248; 248 met first-party signaal); DE11 208 geëvalueerd → 6 READY (4 nieuw ACTIVE Amazon.de, 2 al ACTIVE behouden); totaal 3.600 ACTIVE (NL 1.638/DE 1.962), 7.546 unieke koopbare onderdelen; 0 nieuwe eerste koopmogelijkheden wegens ontbrekende geautoriseerde bron voor ongedekte onderdelen |
| **Fase 121A** — Hermeting ASIN-relatiekandidaten met Route B | Agent 1 | **afgerond; geen productiewijziging nodig** | 9.023 archiefkandidaten opnieuw geëvalueerd met Route B en bestaand zelfde-ASIN-bewijsherstel: zonder herstel 275 READY / 8.634 NEEDS / 114 REJECTED, met herstel 318 READY / 8.593 NEEDS / 112 REJECTED (5.817 verrijkt; titel 1.758, merk 1.014, NL-levering 269, GTIN 162). Route B zonder onafhankelijke ASIN-relatie: 318 rijen over 288 onderdelen (106 zonder URL, 212 met URL zonder ASIN-relatie), alle `amazon.de`. Alle 318 al gedekt in productie op dezelfde marktplaats en al in eerdere eigenaarrelease of ACTIVE → 0 kiesbaar, geen release `121a1`, 0 nieuwe ACTIVE, 0 nieuwe eerste koopmogelijkheden. Zes Fase 116-leveringsgevallen in productie geverifieerd: 6/6 koopbaar met actieve `amazon.de`-aanbieding; B9 gesloten |
| **Fase 121** — First Buy-Link Acquisition: Amazon + eBay | Agent 1 | **afgerond en gemerged; productie gevalideerd** | 250 werkvoorraadonderdelen in 10 batches van 25 verwerkt; 1.500 eBay Browse-calls (quotum 4.630 → 3.070); 59 bestaande NEEDS_EVIDENCE-kandidaten hergebruikt; 18 nieuwe ACCEPT-aanbiedingen voor 17 unieke onderdelen; 17 nieuwe eerste directe kooplinks add-only geïmporteerd (archief 11.070 → 11.087 ACTIVE; NL 7.057 → 7.073, DE 4.013 → 4.014); Amazon.nl/DE gecontroleerd via bestaande archieven (0 nieuwe ASIN's/READY/ACTIVE); productie: Amazon 3.600 (NL 1.638/DE 1.962), eBay 13.671, unieke koopbare onderdelen 7.563 (was 7.546), zonder kooplink 10.917 (was 10.934); 17/17 nieuwe pagina's live HTTP 200 met item en campagne |
| **Fase 124** — Dual-Market Expansion After Quota Reset | Agent 1 | **afgerond en gemerged; productie gevalideerd** | Bestaande Fase 123-werkvoorraad hervat: 542 resterend (442 P0, 100 P1), 108 eerder onderzochte onderdelen niet opnieuw aangeraakt. Live Browse-quotum 70 resterend (limiet 5.000, gebruikt 4.930, reset 2026-12-17T08:00:00Z, geen 429) tegen 120 reserve → 0 live zoek-calls; 541 per-onderdeel/per-bestemming hervatbare checkpoints bewaard. 32 opgeslagen NEEDS_EVIDENCE-kandidaten offline geëvalueerd (0 calls): 1 ACCEPT (`11061621110`, `v1|284171045146|0`, eBay.nl) en 31 NEEDS_EVIDENCE; bestaande 828-reviewronde niet herhaald. 1 add-only ACTIVE geïmporteerd (archief 11.166 → 11.167; NL 7.116 → 7.117, DE 4.050 ongewijzigd); 1 eerste NL en 1 eerste gecombineerde koopmogelijkheid; DE ongewijzigd. Productie na deploy `4152bd35`: 1/1 nieuwe aanbieding NL+DE PASS, 38/38 retentie PASS, NL 7.605, DE 3.772, gecombineerd 7.618, alleen NL 3.846, alleen DE 13, beide 3.759, geen van beide 10.862; eBay 13.735 ACTIVE / 6.146 onderdelen; Amazon ongewijzigd 3.600 / 2.180 |
| **Fase 124 — live hervatting** — Quotumreset en batchhervatting van 541 checkpoints | Agent 1 | **afgerond en gemerged; productie gevalideerd** | Live quotum 5.000 resterend (limiet 5.000, gebruikt 0, reset 2026-12-18T08:00Z, geen 429) tegen reserve 120; 541 bewaarde checkpoints in 22 batches van max. 25 hervat (2 testonderdelen + 539 hoofdbatch): 1.956 search + 215 getItem = 2.171 calls hoofdrun (2.179 totaal), 0 fouten, 149 ACCEPT (79 eBay.nl / 70 eBay.de), 69 REVIEW, 193 REJECT, 130 NO_LISTING_FOUND; 0 resterende checkpoints. Add-only import 118 ACTIVE (73 nieuwe onderdelen + 45 extra; 48 eBay.nl / 70 eBay.de; 0 updates/conflicten/gate-afwijzingen; archief 11.167 → 11.285, NL 7.117 → 7.165, DE 4.050 → 4.120, 4.243 actieve onderdelen). 15 eerste NL, 70 eerste DE, 73 eerste gecombineerd. Productie na deploy `f5b590dd`: 118/118 nieuwe aanbiedingen PASS, 39/39 retentie PASS, NL 7.605 → 7.620, DE 3.772 → 3.842, gecombineerd 7.618 → 7.691, beide 3.759 → 3.771, alleen NL 3.846 → 3.849, alleen DE 13 → 71, geen van beide 10.862 → 10.789; eBay 13.735 → 13.835 ACTIVE / 6.146 → 6.220 onderdelen; Amazon ongewijzigd 3.600 / 2.180. Bewaarde invoercheckpoints `output/phase124/checkpoints` ongewijzigd; live bewijs in `output/phase124/live/**` en `output/phase124/live_results.json` |

| **Fase 128** — Site-audit verbeteringen (UX, toegankelijkheid, SEO) | Agent 3 (Site-audit) | **afgerond en gemerged; productie gevalideerd** | Tailwind-config hersteld (`@config`), responsieve headers NL/DE, skip-links en focusstijlen, zoeklabel/ARIA, compacte cookiebalk NL/DE, OG/Twitter/hreflang en JSON-LD, datakwaliteitbadge en H2-badges, titels/omschrijvingen partieel ingekort; PR #451 + #453, productie 23/23 controles en `de4_production_verification` 62/62 groen; open: paginering/inklappen lange lijsten, CSP-handhaving, langere cache-headers |

## 4. Actuele branches en PR's

Peildatum: **2026-12-16 22:50Z**, `main` = `2db8fb5a2353f581477346fb6727567d640b6c9e`. Wave 10H (#422) is op `main` squashed als `2db8fb5` en om 22:46Z in productie gevalideerd. Eerdere peildatum 2026-12-16 20:55Z, `main` = `2c51911adc8a8520a6956955abc9ce16d1ea320b`. De dagruns #415, #416 en #417 zijn achtereenvolgens gemerged; PR #417 leverde productiecommit `0717d74` (Render deployment 20:02Z). Agent 1 heeft Fase 117 (#405, #406, #408), Fase 118 (#409, #410, #412, #413) en Fase 119 (#418 productiecommit `9676523`, #420 rapport) gemerged; Wave 10G (#419) is op `main` squashed als `2c51911` en om 20:51Z in productie gevalideerd. De rijen van Agent 1 hieronder blijven ongewijzigd en zijn in de wijzigingslog van §12 terug te vinden.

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
| Agent 2 | idem | #415 (dagrun 2026-12-14) | `0a1107f` | gemerged, productie gevalideerd |
| Agent 2 | idem | #416 (dagrun 2026-12-15) | `3f17a40` | gemerged, productie gevalideerd |
| Agent 2 | idem | #417 (dagrun 2026-12-16) | `0717d74cfd382f5e4b8be063a6b2993b7b8c1f5f` | gemerged, productie gevalideerd |
| Agent 2 | idem | #419 (Wave 10G: ledger, watchdog/dispatcher, wachtrijen, quotum) | `2c51911adc8a8520a6956955abc9ce16d1ea320b` | gemerged, CI groen (10 checks), productie gevalideerd |
| Agent 2 | idem | #422 (Wave 10H: productie-first wachtrijen, quotum, routeopbrengst, 500 Amazon-kandidaten) | `2db8fb5a2353f581477346fb6727567d640b6c9e` | gemerged, CI groen (10 checks), productie gevalideerd 22:46Z |
| Agent 1 | `freebuff/phase121` | #426 (Fase 121: 17 nieuwe eerste eBay-kooplinks uit werkvoorraad) | `d15b0d4b167184895ed9aa1f75a690cfe6c0aa85` | gemerged, CI groen (run `49938154564`, 10/10), productie gevalideerd 00:13Z |
| Agent 1 | `freebuff/phase124-live-resume` | #439 (live hervatting 541 checkpoints + import 118) | `f5b590dd2f779be8afd2b0f48e5a9467d6efead6` | gemerged, CI groen (10/10) |
| Agent 3 (Site-audit) | `freebuff/site-audit-improvements` | #451 | `428b49687685f9b446d0f783f31f7fef7cbfba67` | gemerged, CI 10/10 groen |
| Agent 3 (Site-audit) | `freebuff/site-audit-og-fix` | #453 | `bb53cd43a8a5be7a4c640b3c0e81b19d288acd23` | gemerged, CI 10/10 groen, productie 23/23 |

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
| `src/affiliate/AsinRelationReassessment.js`, `scripts/phase121a_*.mjs`, `tests/phase121a_asin_relation_route_b.test.js`, `output/phase121a/**`, `PHASE121A_ASIN_RELATION_ROUTE_B_REPORT.md` (121A) | | |
| | `src/affiliate/CommercialSearchQueues.js` (10G) | |
| | `src/affiliate/DailyRunLedger.js`, `EbayDispatchWatchdog.js`, `EbayDailyDispatcher.js`, `WorkflowCoordinator.js` (10G) | |
| | `scripts/dual_market_affiliate_expansion.mjs`, `scripts/record_ebay_daily_run_outcome.mjs`, `scripts/ebay_daily_dispatch_watchdog.mjs` (10G) | |
| | `.github/workflows/dual-market-expansion.yml`, `.github/workflows/ebay-daily-dispatch.yml` (10G) | |
| | `tests/wave10g_commercial_growth.test.js`, `output/wave10g/**`, `output/dual-market/COMMERCIAL_SEARCH_QUEUES.json`, `WAVE10G_COMMERCIAL_GROWTH_REPORT.md` (10G) | |
| | `src/affiliate/CommercialSearchQueues.js`, `ProductionAdmission.js`, `WorkflowCoordinator.js`, `scripts/dual_market_affiliate_expansion.mjs` (10H) | `src/databaseMonitor.js` (10H: additief veld `delivery_markets_by_part`; registratie §12) |
| | `scripts/wave10h_candidate_evidence_expansion.mjs`, `tests/wave10h_live_commercial_acceleration.test.js`, `output/wave10h/**`, `output/dual-market/DUAL_MARKET_REPORT.json`, `WAVE10H_LIVE_COMMERCIAL_ACCELERATION_REPORT.md` (10H) | |

Agent 3 (Fase 128, site-audit) wijzigt CSS (`css/input.css`, `css/styles.css`, `css/tailwind.css`), `index.html`, `og-image.png`, UI-templates onder `src/components/` (inclusief `de/GermanLayout.js`), `src/components/SeoMeta.js`, `src/components/SiteAnalytics.js`, `src/i18n/messages/de-DE.js` en de fallback-HTML in `server.js`; registratie in §3, §4 en §12.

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

Live gemeten via `/api/database-monitor/coverage.json`, **2026-12-16 20:51Z**, productiecommit `2c51911adc8a8520a6956955abc9ce16d1ea320b`.

| Meetpunt | Waarde | Toe te schrijven aan |
|---|---:|---|
| Amazon ACTIVE | **3.596** | 3.574 na Wave 10E; +22 door Agent 1 (Fase 117/118) |
| waarvan `amazon.nl` / `amazon.de` | 1.638 / 1.958 | Agent 1 |
| Runtime-overlay | 150 aanbiedingen, 0 afgekeurd | Agent 1 |
| eBay ACTIVE (productiestore) | **13.654** | dagruns #415/#416/#417; repositorystore 11.070 |
| Unieke koopbare onderdelen NL | **7.546** | productie; repositorywachtrij noemt 5.510 NL koopbaar |
| Unieke koopbare onderdelen DE | **3.755** | productie; NL-only 3.791, DE-only 0 |
| Catalogusonderdelen zonder enige kooplink | **10.934** | productie; repositorywachtrij 12.970 |
| GSC-prioriteitsonderdelen zonder kooplink | **765** (364 P1; 79 onderhoud/reparatie) | productie-buyable + repository-fitments; repositoryqueue 1.452 |
| Nieuwe publicaties door Agent 2 in Wave 10G | **0** | geen extra batch in verwerkt venster; wachtrijen en budget staan klaar voor de volgende run |
| Render-dispatcher | **DISABLED** (`DISPATCHER_DISABLED`) | `EBAY_DAILY_DISPATCH_ENABLED` staat niet op `true` op Render; tokenstand niet zichtbaar zolang de vlag uit staat |

Dagrun-ledger hersteld op 2026-12-16: run `49471812522` = 206 calls, 11.066→11.070, +4 ACTIVE, 6 eerste NL-links, 11 verzendbewijsverbeteringen, PR #415; run `49531941434` = 200 calls, PR #416; run `49762441046` = 200 calls, PR #417, gestart door GitHub-watchdogrun `49762369209` (niet door Render). Productie toonde vóór deze release nog `live_api_calls: 0` door de oude fout; na deployment van Wave 10G om 20:51Z toont de monitor bevestigd `live_api_calls: 200` voor run `49762441046`. Agent 1 Fase 119 (#418/#420) meldt 0 nieuwe ASIN's, 0 nieuwe ACTIVE-aanbiedingen en 0 nieuwe eerste koopmogelijkheden; de commerciële stand bleef daardoor gelijk.

Bewijsstand die Agent 2 heeft gemeten (archief, 9.023 rijen): 2.033 onderdelen met meer dan één
ASIN, 72 met een afgewezen én een alternatief ASIN, 338 rijen die alleen op de ASIN-relatie
wachten, 211 GTIN's met 0 conflicten en 23 NL/DE-verbindingen, en een waargenomen
fabrikantnummer in slechts 7 rijen.

Kennisbank (run `49409200743`, 0 eBay-calls): `READY`, 16 manifestbestanden, 4.749 records,
**151 OEM-nummers**, **302 modelrelaties**, **0 GTIN's**. Wave 10G levert 267 bestaande
kandidaten opnieuw aan Agent 1 in `output/wave10g/wave10g_candidate_delivery.json`, met
behoud van alternatieve ASIN's en zonder wijziging van de matchingregels.

### 7.1 Wave 10H — Live Commercial Acceleration (stand vóór de 17-12-run)

Gemeten 2026-12-16 22:31-22:34 UTC. **De dagrun van 17 december (venster 08:00 UTC,
primaire run vanaf 08:30 UTC) is nog niet uitgevoerd; live groei in Wave 10H is daarom nog
0 en alle runmetrieken zijn `pending`.** De vertraagde geplande run `49919857127` van
16-12 22:22 UTC op `main` `e07ed76` werd door de bestaande idempotente guard overgeslagen
(0 API-calls, 0 artefacten, geen PR).

- **Productie-first:** wachtrijen worden nu ná `fetchProductionSnapshot()` gebouwd. De
  buyable-snapshot krijgt het additieve veld `delivery_markets_by_part` (`nl`/`de`,
  inclusief cross-border en runtime Amazon/eBay-aanbiedingen); oude snapshots vallen terug
  op `marketplace_by_part`. Onbetrouwbare/ontbrekende snapshot => geen herclassificatie en
  eerste-koopclaims blijven `null`.
- **Quotum:** onbekend resterend quotum geeft `QUOTA_UNKNOWN` + budget 0; verbruik telt
  `search + get_item + get_items`; limiet 5.000, reserve 400 en batchmaximum 1.400 blijven.
- **Prioriteit en fairness:** eerste directe kooplink → eerste NL/DE-link → GSC-modellen →
  onderhoud/reparatie → extra aanbiedingen; `search_history` per wachtrij/onderdeel met
  cooldown en rotatie; routeverdeling op gemeten opbrengst `(nieuwe links + 0,03*200)/
  (calls+200)` ten opzichte van de basisgewichten, met exploratievloer 0,02.
- **Amazon:** 500 nieuwe kandidaten buiten de oude 267 in
  `output/wave10h/wave10h_candidate_delivery.json` (199 `READY_FOR_ACTIVATION`, 301
  `NEEDS_EVIDENCE`; 98 `amazon.nl`, 402 `amazon.de`; 294 unieke onderdelen; 325 met
  alternatieve ASIN's; 58 supersessierelaties; 29 documentaire fitmentonderdelen; 53
  officiële documentonderdelen; 8.422 fitmentonderdelen / 200.663 waarnemingen; 5.570
  zelfde-ASIN-herstelde rijen); geen Creators API, geen activatie, matchingregels ongewijzigd.
- **Productiestand (nulmeting):** 13.654 eBay ACTIVE, 3.596 Amazon ACTIVE (NL 1.638 / DE 1.958), 7.546 unieke koopbare onderdelen NL / 3.755 DE, 10.934 zonder kooplink; dispatcher `DISABLED (DISPATCHER_DISABLED)`.
- **Release en productiecontrole:** PR #422, head `52cae64b04ef90f937ca72978248ce13fb8a9721`, squash `2db8fb5a2353f581477346fb6727567d640b6c9e`, CI groen (10 checks). Productie 2026-12-16 22:46Z: `/api/version` = `2db8fb5`, `deployed_at` 22:46:20Z; buyable-snapshot HTTP 200 met `delivery_markets_by_part` 7.546 NL / 3.755 DE; `/database-monitor/` en `/onderdeelnummer/00009302247/` HTTP 200. Niet-live wachtrijrun ná deployment: `NO_BUY_LINK` 10.934, `NO_NL_LINK` 0, `NO_DE_LINK` 3.534 (257 recent overgeslagen; totaal 3.791), `CANDIDATE_MISSING_EVIDENCE` 1.132, `EXTRA_OFFER` 3.755; `delivery_market_aware: true`.
- **Kandidaat-Live-run-opvolging:** na 17-12 08:30 UTC worden trigger/run-ID, vijf wachtrijen,
  calls, nieuwe ACTIVE, eerste NL/DE-links, nieuwe unieke koopbare onderdelen,
  GSC-dekking, calls per nieuwe koopmogelijkheid, PR/CI/merge/deploy en zichtbare
  productie-kooplinks gemeten en hier vastgelegd.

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
| B8 | eBay-cron/trigger: de GitHub-watchdog startte op 16-12 wél de dagrun (`49762369209` → `49762441046`, `event: schedule`, 09:18:30Z); automatische CI, squash-merge (#417) en Render-deploy (`0717d74`) werkten. Wave 10G is gemerged als `2c51911` en in productie actief: ledger gerepareerd, watchdog/dispatcher falen dicht, vijf dynamische zoekwachtrijen en NL+DE-zoektocht voor onderdelen zonder kooplink. De Render-dispatcher staat nog uit | zonder extra Render-activering draait alleen de GitHub-watchdog; het venster van 16-12 is verwerkt | **Agent 2** (watchdog/dispatcher/ledger/wachtrijen); eigenaar voor B10 |
| B10 | Productieactivering van de Render-dispatcher ontbreekt: productie 20:51Z (`2c51911`) meldt `enabled: false`, `disabled_reason: DISPATCHER_DISABLED`, `token_status: null` | zonder `EBAY_DAILY_DISPATCH_ENABLED=true` en `EBAY_DAILY_DISPATCH_TOKEN` (GitHub-token met `actions: write`) start er geen autonome Render-dispatch; de monitor toont DISABLED en de reden | eigenaar (Render-env), daarna Agent 2 (bewijs van de keten) |
| B9 | 6 kandidaten met verlopen DE-leveringsbewijs | **gesloten in Fase 121A:** alle 6 zijn in productie koopbaar met een actieve `amazon.de`-aanbieding (opgelost in Fase 117) | Agent 1 (geverifieerd 2026-12-17) |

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
| **17-12-2026 08:00Z (run vanaf 08:30Z)** | eerste dagrun met Wave 10H waarnemen: trigger/run-ID, vijf wachtrijen, productie-first NL/DE-classificatie, werkelijke calls inclusief getItem, nieuwe ACTIVE, eerste NL/DE-kooplinks, nieuwe unieke koopbare onderdelen, extra GSC-dekking, calls per nieuwe koopmogelijkheid, automatische PR/CI/merge/deploy en zichtbare kooplinks op productie-onderdeelpagina's; geen extra batch in het venster van 16-12 | Agent 2 |
| **16-12-2026, eigenaar** | `EBAY_DAILY_DISPATCH_ENABLED=true` en `EBAY_DAILY_DISPATCH_TOKEN` (GitHub-token met `actions: write`) zetten op Render; productie 20:02Z toont nog `DISABLED (DISPATCHER_DISABLED)`. Daarna toont de monitor ENABLED en start de Render-dispatcher de dagrun | eigenaar |
| 17-12-2026 | **afgerond in Fase 121A:** 338 ASIN-relatierijen herbeoordeeld met Route B + zelfde-ASIN-bewijsherstel; 318 READY over 288 onderdelen, alle 318 al gedekt; 0 kiesbaar; geen release `121a1` | Agent 1 |
| 17-12-2026 | **afgerond in Fase 121A:** 6 kandidaten met oud leveringsbewijs in productie geverifieerd; 6/6 koopbaar met actieve `amazon.de`-aanbieding; B9 gesloten | Agent 1 |
| deze week | Creators API/SiteStripe/leveranciersfeed aanleveren (B1–B3) | eigenaar |
| deze week | MPN- en merkgat verkleinen binnen de bestaande bronnen (B5, B7) | Agent 2 |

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
| 2026-12-16 20:10 | Agent 2 (Wave 10G) | Wave 10G geïmplementeerd en gemeten; gedeeld bestand `docs/AGENT_COORDINATION.md` bijgewerkt met registratie. Dagruns geanalyseerd: `49471812522` (206 calls, +4 ACTIVE, 6 NL-links, PR #415), `49531941434` (200 calls, PR #416), `49762441046` (200 calls, PR #417, trigger GitHub-watchdog `49762369209`, niet Render). Ledger historisch gerepareerd; `Number(null)`-fout vervangen door `toNullableNumber`; watchdog/dispatcher lezen ledger, falen dicht op queryfout/timeout/niet-schrijfbare state en reconciliëren vóór herkansing. Vijf dynamische wachtrijen: `NO_BUY_LINK` 12.970, `NO_NL_LINK` 0, `NO_DE_LINK` 1.498 (257 recent overgeslagen), `CANDIDATE_MISSING_EVIDENCE` 1.132, `EXTRA_OFFER` 3.755; GSC/onderhoud/reparatie eerst; fitments uit 8 `.jsonl.gz`-shards. Budget blijft 1.400/5.000/400; ongebruikt budget draagt over naar volgende fase en top-up vult tot 1.400 calls. 267 kandidaten opnieuw aan Agent 1 geleverd met behoud van alternatieve ASIN's; Amazon-matchingregels ongewijzigd. Lokale checks: 59/59 gerichte tests, `npm run test:gate` 7/7, `node --check`, `git diff --check` groen. Geen nieuwe live batch in het verwerkte venster van 16-12; live groei in deze wave 0. Productie vóór deploy 20:02Z (`0717d74`): Amazon 3.596, eBay 13.654, NL 7.546, DE 3.755, 10.934 zonder kooplink, 765 GSC-gaten (productie), dispatcher `DISABLED (DISPATCHER_DISABLED)`; benodigde Render-variabelen: `EBAY_DAILY_DISPATCH_ENABLED=true` en `EBAY_DAILY_DISPATCH_TOKEN` | `WAVE10G_COMMERCIAL_GROWTH_REPORT.md`, `output/wave10g/wave10g_ledger_repair.json`, `output/wave10g/wave10g_growth_priorities.json`, `output/wave10g/wave10g_candidate_delivery.json`, `output/dual-market/COMMERCIAL_SEARCH_QUEUES.json`, `data/affiliate/ebay_daily_run_ledger.json` |
| 2026-12-16 20:55 | Agent 2 (Wave 10G) | Release #419 gemerged (head `170c0faf7147a859e74ca06629ef95de33296aec`; squash `2c51911adc8a8520a6956955abc9ce16d1ea320b`); CI groen (10 checks). Gedeeld bestand `docs/AGENT_COORDINATION.md` bijgewerkt na merge. Productie om 20:51Z op `2c51911` gevalideerd: `/api/version`, `/database-monitor/` HTTP 200 met dispatcherblok, monitor toont herstelde ledger `live_api_calls: 200` voor `49762441046`, buyable 7.546 uniek (13.654 eBay / 3.596 Amazon ACTIVE), onderdeelpagina's `/onderdeelnummer/00009302247/` en `/de/ersatzteil/00009302247/` HTTP 200 met kooplinks. Geen nieuwe live batch; geen nieuwe eerste kooplinks; productiestand gelijk aan nulmeting (NL 7.546 / DE 3.755, 10.934 zonder kooplink, 765 GSC-gaten in productie). Render-dispatcher blijft `DISABLED (DISPATCHER_DISABLED)`; vereist `EBAY_DAILY_DISPATCH_ENABLED=true` en `EBAY_DAILY_DISPATCH_TOKEN` op Render. Agent 1 Fase 119 (#418/#420) gelezen: 0 nieuwe ASIN's/ACTIVE/koopmogelijkheden | PR #419, squash `2c51911`, `WAVE10G_COMMERCIAL_GROWTH_REPORT.md`, productiecontrole 20:51-20:53Z |
| 2026-12-16 22:45 | Agent 2 (Wave 10H) | Wave 10H geïmplementeerd en gemeten; gedeeld bestand `docs/AGENT_COORDINATION.md` en `src/databaseMonitor.js` bijgewerkt (additief `delivery_markets_by_part` naast ongewijzigd `marketplace_by_part`). Productiesnapshot vóór wachtrijopbouw; leveringskaart NL/DE inclusief cross-border; `QUOTA_UNKNOWN` geeft budget 0; verbruik telt search + get_item + get_items; limiet 5.000/reserve 400/batch 1.400; prioriteit eerste directe link → eerste NL/DE-link → GSC → onderhoud/reparatie → extra; zoekhistorie/cooldown/rotatie; gemeten routegewichten met prior 0,03 en exploratievloer 0,02. Amazon: 500 nieuwe kandidaten buiten de oude 267 (199 READY / 301 NEEDS; 98 NL / 402 DE; 294 onderdelen; 325 alternatieve ASIN's; 58 supersessies; 29 documentaire fitmentonderdelen; 53 officiële documentonderdelen; 8.422 fitmentonderdelen / 200.663 waarnemingen; 5.570 zelfde-ASIN herstel), geen Creators API, matchingregels ongewijzigd. Dagrun 17-12 08:30Z nog niet uitgevoerd; vertraagde run `49919857127` (16-12 22:22Z) idempotent overgeslagen (0 calls/0 artefacten/geen PR). Lokale checks: Wave 10H 7/7, Wave 10G 6/6, Wave 8N/dual-market/DE-2 geslaagd, `npm run test:gate` 7/7, `node --check`, `git diff --check` groen; lokale snapshot `delivery_markets_by_part` 5.512 NL / 3.755 DE | `WAVE10H_LIVE_COMMERCIAL_ACCELERATION_REPORT.md`, `output/wave10h/wave10h_candidate_delivery.json`, `output/wave10h/wave10h_candidate_evidence_expansion.json`, `output/dual-market/COMMERCIAL_SEARCH_QUEUES.json`, `src/databaseMonitor.js`, `tests/wave10h_live_commercial_acceleration.test.js` |

| 2026-12-16 22:50 | Agent 2 (Wave 10H) | Release #422 gemerged (head `52cae64b04ef90f937ca72978248ce13fb8a9721`; squash `2db8fb5a2353f581477346fb6727567d640b6c9e`); CI groen (10 checks), GraphQL `mergeStateStatus=CLEAN`. Productie om 22:46Z op `2db8fb5` gevalideerd: `/api/version`, buyable-snapshot HTTP 200 met `delivery_markets_by_part` (7.546 NL / 3.755 DE; 13.654 eBay / 3.596 Amazon ACTIVE), `/database-monitor/` en `/onderdeelnummer/00009302247/` HTTP 200. Niet-live wachtrijrun ná deployment: `NO_BUY_LINK` 10.934, `NO_NL_LINK` 0, `NO_DE_LINK` 3.534 (257 recent overgeslagen; totaal 3.791), `CANDIDATE_MISSING_EVIDENCE` 1.132, `EXTRA_OFFER` 3.755; `delivery_market_aware: true`. Geen nieuwe live batch; live run 17-12 08:30Z nog pending; geen nieuwe eerste kooplinks en geen groei geclaimd. Vertraagde run `49919857127` (16-12 22:22Z) idempotent overgeslagen (0 calls/0 artefacten/geen PR). Render-dispatcher blijft `DISABLED (DISPATCHER_DISABLED)`; vereist `EBAY_DAILY_DISPATCH_ENABLED=true` en `EBAY_DAILY_DISPATCH_TOKEN` | PR #422, squash `2db8fb5`, `WAVE10H_LIVE_COMMERCIAL_ACCELERATION_REPORT.md`, productiecontrole 22:46Z |

| 2026-12-16 23:10 | Agent 1 (Fase 120) | Fase 120 geïmplementeerd en live: GSC A/B/C gescheiden (A 14 catalogusonderdelen/2 zonder kooplink; B 3 gekoppeld/0 zonder kooplink; C 1.687 zonder kooplink in 63 families, alleen familiecontext), bestemmingsanalyse 2.878 klikken (82 direct, 2.796 dynamische zoeklink, 0 niet-classificeerbaar, 0 verzonnen zoektermen), werkvoorraad 250 onderdelen zonder kooplink (A 2/B 0/C 248; 248 met gemeten first-party signaal), veilige zoekintentieregistratie zonder ruwe query/cookies, release `120a1` via bestaande `activate-released` (dry-run + apply: 6 geëvalueerd, 4 nieuw ACTIVE Amazon.de, 2 al ACTIVE behouden, 0 NEEDS/REJECTED). Productie na: Amazon 3.600 (NL 1.638/DE 1.962), overlay 154, unieke koopbare onderdelen 7.546, nieuwe eerste koopmogelijkheden 0 (onvoldoende geautoriseerde bron voor 1.689 ongedekte onderdelen). Live pagina's van de 4 nieuwe DE-links HTTP 200 met ASIN; bestaande 3.596 ACTIVE, 36.960 zoeklinks, eBay en scheduler behouden | PR #423, squash `1aac247fcbd719dabc16bd97a90a40ebde07ed34`, CI-run `49926749989` 10/10 groen, `PHASE120_SEARCH_DEMAND_DIRECT_BUY_GROWTH_REPORT.md`, `output/phase120/**` |
| 2026-12-17 00:15 | Agent 1 (Fase 121) | Fase 121 geïmplementeerd en live: 250 werkvoorraadonderdelen in 10 batches van 25 verwerkt; 1.500 eBay Browse-calls (quotum 4.630 → 3.070, reset 17-12 08:00Z); 59 bestaande NEEDS_EVIDENCE-kandidaten hergebruikt (0 ACTIVE); 18 nieuwe ACCEPT-aanbiedingen voor 17 unieke onderdelen; 17 nieuwe eerste kooplinks add-only geïmporteerd (archief 11.070 → 11.087 ACTIVE; NL 7.057 → 7.073, DE 4.013 → 4.014); Amazon.nl/DE via bestaande archieven gecontroleerd (0 nieuwe ASIN's/READY/ACTIVE); productie na deploy: Amazon 3.600 (NL 1.638/DE 1.962), eBay 13.671, unieke koopbare onderdelen 7.563 (was 7.546), zonder kooplink 10.917 (was 10.934); 17/17 nieuwe onderdeelpagina's HTTP 200 met item en `campid=5339245312`, BR 600-modelpagina en zoekresultaat gecontroleerd; bestaande ACTIVE, analytics, scheduler en kill-switches behouden | PR #426, squash `d15b0d4b167184895ed9aa1f75a690cfe6c0aa85`, CI-run `49938154564` 10/10 groen, `PHASE121_FIRST_BUY_LINK_ACQUISITION_REPORT.md`, `output/phase121/**` |

| 2026-12-17 00:07 | Agent 1 (Fase 121A) | Fase 121A gemeten en afgerond (Agent 2 heeft gelijktijdig Fase 121 voor eBay op branch `freebuff/phase121` / PR #426; dit Agent 1-werk heet daarom Fase 121A): 9.023 archiefkandidaten opnieuw geëvalueerd met Route B en bestaand zelfde-ASIN-bewijsherstel. Zonder herstel 275 READY / 8.634 NEEDS / 114 REJECTED; met herstel 318 READY / 8.593 NEEDS / 112 REJECTED. Route B zonder onafhankelijke ASIN-relatie: 318 rijen over 288 onderdelen (106 zonder URL, 212 URL zonder ASIN-relatie), alle `amazon.de`. Alle 318 al in productie gedekt op dezelfde marktplaats en al in eerdere owner-release of ACTIVE → 0 kiesbaar; geen release `121a1` geschreven (script weigert lege release); 0 nieuwe ACTIVE, 0 nieuwe ASIN's, 0 nieuwe eerste koopmogelijkheden. Zes Fase 116-leveringsgevallen geverifieerd: 6/6 koopbaar met actieve `amazon.de`-aanbieding; B9 gesloten. Productiecommit onveranderd `e501e46da9a7eeafb754eb53810175f9e3d653d1`; coverage vóór en na gelijk: Amazon 3.600 (NL 1.638/DE 1.962), overlay 154, 0 afgekeurd, unieke koopbare onderdelen 7.546, eBay 13.654, scheduler 9.027 items niet gepauzeerd. Grootste resterende archiefblokkades: `BRAND_NOT_VERIFIABLE` 5.740 + `MISSING_BRAND` 780, titel/onderdeelnummer 616, meerdere onderdeelnummers 580, kit/assembly 343. Checks: Phase 121A-test 4/4, `npm run test:gate` 7/7, `node --check`, `git diff --check` groen | `PHASE121A_ASIN_RELATION_ROUTE_B_REPORT.md`, `output/phase121a/**`, `tests/phase121a_asin_relation_route_b.test.js` |

| 2026-12-17 00:20 | Agent 1 (Fase 121A) | Release #427 gemerged (head `3898dfec16d23ee7e8efb1219d7ee532afa27274`; squash `0fa70a53be5ff83ed04ac83b6a9fece058fc6a74`); CI groen (10 checks, run `49939147498`). Productie om 00:19:41Z op `0fa70a53` gevalideerd: `/api/version` = `0fa70a53be5ff83ed04ac83b6a9fece058fc6a74`; Amazon 3.600 (NL 1.638/DE 1.962), overlay 154, 0 afgekeurd; unieke koopbare onderdelen 7.563 (17 nieuwe eerste eBay-kooplinks van Agent 2 Fase 121 / PR #426, squash `d15b0d4`); Amazon ongewijzigd; onderdeelpagina `/onderdeelnummer/11356401703/` HTTP 200. Geen release 121a1, 0 nieuwe ACTIVE, 0 nieuwe eerste koopmogelijkheden; B9 gesloten | PR #427, squash `0fa70a5`, `PHASE121A_AMAZON_ASIN_RELATION_ROUTE_B_REPORT.md`, productiecontrole 00:19Z |

Een nieuwe regel wordt **onderaan** toegevoegd. Bestaande regels worden niet herschreven, ook
niet als ze verouderd zijn; een correctie is een nieuwe regel met datum.

| 2026-12-17 01:10 | Agent 1 (Fase 122) | Fase 122 afgerond: 63 REVIEW- en 59 eerdere NEEDS_EVIDENCE-kandidaten hersteld en gededupliceerd (173 unieke `part+marketplace+item`-combinaties; 3 ACCEPT-aanbiedingen voor 2 onderdelen, 1 bewezen REJECT, 169 NEEDS_EVIDENCE; 0 van de 59 eerdere NEEDS_EVIDENCE hersteld). Nieuwe werkvoorraad 500 onderdelen (C 257, D 243; A/B 0) in 20 batches van max. 25 verwerkt: 39 ACCEPT-onderdelen (3 uit hergebruikte NEEDS_EVIDENCE zonder API-calls, 36 uit zoekopdrachten), 261 REVIEW, 3 REJECT, 126 LISTINGS_FILTERED_OUT, 71 NO_LISTING_FOUND. 42 ACCEPT-aanbiedingen voor 41 unieke onderdelen; 41 nieuwe eerste kooplinks add-only geïmporteerd (archief 11.087 → 11.128 ACTIVE; NL 7.073 → 7.094, DE 4.014 → 4.034). Quotum 3.040 → 700 (2.340 calls: 1.968 search + 372 getItem; review 130, werkvoorraad 2.210; reserve 400 behouden). Amazon ongewijzigd (3.600 ACTIVE / 2.180 onderdelen; 0 nieuwe ASIN's). Productie na deploy `14d55d78f23abd017a466c8371a64562d66dc7ac`: 7.604 unieke koopbare onderdelen (was 7.563), 10.876 zonder kooplink (was 10.917), eBay 13.712 ACTIVE / 6.131 onderdelen; 41/41 NL-pagina's HTTP 200 met item en `campid=5339245312`; 20 DE-pagina's informatief HTTP 200 (`ships_to_de=false`). Bestaande ACTIVE, analytics, scheduler en kill-switches behouden | PR #431, squash `14d55d78f23abd017a466c8371a64562d66dc7ac`, CI-run `49947163157` groen, `PHASE122_EBAY_FIRST_BUY_LINK_WAVE2_REPORT.md`, `output/phase122/**`, `tests/phase122_first_buy_link_wave2.test.js` |

| 2026-12-17 02:40 | Agent 1 (Fase 123) | Fase 123 (eBay NL + DE Wave 3) afgerond: 828 REVIEW-aanbiedingen (261 onderdelen) per bestemmingsland opnieuw geëvalueerd (389 registry-hergebruik, 60 gerichte `getItem`; 0 ACCEPT, 821 NEEDS_EVIDENCE, 7 REJECT; 821 NL- en 53 DE-bevestigd). Nieuwe werkvoorraad 650 (500 P0, 150 P1; exclusief Fase 121/122); 108 onderdelen in 5 batches van max. 25 verwerkt, 17 P0 DEFERRED_QUOTA. 46 ACCEPT-aanbiedingen (27 eBay.nl / 19 eBay.de); 38 add-only ACTIVE geïmporteerd (22 eBay.nl + 16 eBay.de; archief 11.128 → 11.166; NL 7.094 → 7.116, DE 4.034 → 4.050); 13 nieuwe onderdelen + 25 extra aanbiedingen; 0 eerste NL, 16 eerste DE, 13 eerste gecombineerd. Quotum 640 → 130 (480 calls: 60 review-getItem + 51 + 332 search + 37 getItem; 3,42 calls/nieuw onderdeel; reserve 120); NL-herstel `00001903421` apart 1 search (100 → 90). Productie na PR #433 eerste controle 17 fouten (DE-only lek op NL-pagina's, 3 extra NL-offers niet primair, NL-bewijs `00001903421`); PR #435 (CI 10/10 groen, squash `bb4833521ad41db434ec0acfafa0a35310bac736`) fixte NL-marktresolutie, offerfilter, NL-badge en bewijs-upgrade en herstelde `00001903421`. Productie na deploy: 38/38 productiechecks PASS (38 NL + 38 DE pagina's), NL 7.604, DE 3.772, gecombineerd 7.617, alleen NL 3.845, alleen DE 13, beide 3.759, geen van beide 10.863; Amazon ongewijzigd 3.600 / 2.180; eBay productie 13.734 ACTIVE / 6.145 onderdelen; bestaande ACTIVE behouden | PR #433, PR #435, squash `bb4833521ad41db434ec0acfafa0a35310bac736`, `PHASE123_EBAY_NL_DE_FIRST_BUY_LINK_WAVE3_REPORT.md`, `output/phase123/**`, `tests/phase123_ebay_nl_de_wave3.test.js` |

| 2026-12-17 03:55 | Agent 1 (Fase 124) | Fase 124 (Dual-Market Expansion After Quota Reset) gestart en functioneel uitgevoerd: bestaande Fase 123-werkvoorraad hervat (542 resterend: 442 P0, 100 P1; 108 eerder onderzocht overgeslagen; 17 eerdere DEFERRED_QUOTA herkenbaar). Live Browse-quotum gecontroleerd: 70 resterend (limiet 5.000, gebruikt 4.930, reset 2026-12-17T08:00:00Z, geen 429; bulk-quotum 5.000 ongebruikt omdat bulk alleen levering/GTIN/affiliate zonder productidentiteit levert en vast NL-context heeft). 70 < bestaande reserve 120 → effectief budget 0, dus 0 live Browse search/getItem-calls en 541 hervatbare checkpoints (`output/phase124/checkpoints`, per onderdeel en bestemmingsland, `PENDING_QUOTA`) bewaard. 32 opgeslagen NEEDS_EVIDENCE-kandidaten op resterende werkvoorraadonderdelen offline geëvalueerd met bestaande engine/registry (0 calls): 1 ACCEPT (`11061621110`, `v1|284171045146|0`, eBay.nl, `EXACT_PART_NUMBER_WITH_CORROBORATION`, NL-levering bevestigd, DE `SHIPPING_UNKNOWN`) en 31 NEEDS_EVIDENCE; eerdere 828-reviewronde niet opnieuw aangeroepen (gegroepeerd: 821 productidentiteit/MPN ontbreekt, 768 DE-levering ontbreekt, 7 tegenstrijdig). Add-only import via `MeasuredOfferImporter`: 1 ACTIVE eBay.nl toegevoegd (archief 11.166 → 11.167; NL 7.116 → 7.117, DE 4.050 ongewijzigd; 0 updates); eerste NL-koopmogelijkheid 1, eerste DE 0, eerste gecombineerd 1 (part `11061621110`); NL-dekking 7.604 → 7.605, DE 3.772, gecombineerd 7.617 → 7.618, alleen NL 3.846, alleen DE 13, beide 3.759, geen van beide 10.862. `mergeEbayOfferRecord` beschermt bevestigde `shipping_status`/`shipping_status_de` tegen downgrade door onbewezen status. Tests: Phase 124 7/7, Phase 123 9/9, Phase 122 9/9, Phase 85 merge 5/5, `npm run test:gate` 7/7. Amazon ongewijzigd 3.600 / 2.180 | `output/phase124/**`, `scripts/phase124_preflight.mjs`, `scripts/phase124_import_offline.mjs`, `scripts/phase124_build_results.mjs`, `scripts/phase124_verify_production.mjs`, `tests/phase124_dual_market_expansion.test.js`, `src/affiliate/EbayOfferStore.js` |

| 2026-12-17 04:05 | Agent 1 (Fase 124) | Fase 124 (Dual-Market Expansion After Quota Reset) afgerond en gemerged: bestaande Fase 123-werkvoorraad hervat (542 resterend: 442 P0, 100 P1; 108 eerder onderzocht overgeslagen; 17 eerdere DEFERRED_QUOTA herkenbaar). Live Browse-quotum 70 resterend (limiet 5.000, gebruikt 4.930, reset 2026-12-17T08:00:00Z, geen 429; bulk 5.000 ongebruikt) tegen 120 reserve → 0 live Browse-calls en 541 hervatbare checkpoints (`PENDING_QUOTA`, per onderdeel en bestemmingsland). 32 opgeslagen NEEDS_EVIDENCE-kandidaten offline geëvalueerd (0 calls): 1 ACCEPT (`11061621110`, `v1|284171045146|0`, eBay.nl, `EXACT_PART_NUMBER_WITH_CORROBORATION`, NL `SHIPS_TO_NL_CONFIRMED`, DE `SHIPPING_UNKNOWN`) en 31 NEEDS_EVIDENCE; 828-reviewronde niet herhaald (alleen gegroepeerd). Add-only import 1 ACTIVE eBay.nl (archief 11.166 → 11.167; NL 7.116 → 7.117, DE 4.050 ongewijzigd; 0 updates); 1 eerste NL, 0 eerste DE, 1 eerste gecombineerd (`11061621110`); 0 upgrades. `mergeEbayOfferRecord` beschermt bevestigde `shipping_status`/`shipping_status_de`. Productie na deploy `4152bd35667793ecf48bad69ff4e9558b9728ecf`: 1/1 nieuwe aanbieding NL+DE PASS (NL item + campagne + badge; DE geen directe NL-only link/badge), 38/38 retentie PASS, NL 7.605, DE 3.772, gecombineerd 7.618, alleen NL 3.846, alleen DE 13, beide 3.759, geen van beide 10.862; eBay 13.735 ACTIVE / 6.146 onderdelen; Amazon 3.600 / 2.180 ongewijzigd. Tests: Phase 124 7/7, Phase 123 9/9, Phase 122 9/9, Phase 85 5/5, `test:gate` 7/7 | PR #437, CI-run `49971746415` 10/10 groen, squash `4152bd35667793ecf48bad69ff4e9558b9728ecf`, `PHASE124_DUAL_MARKET_EXPANSION_REPORT.md`, `output/phase124/**`, `scripts/phase124_*.mjs`, `tests/phase124_dual_market_expansion.test.js` |

| 2026-12-17 09:11 | Agent 1 (Fase 124 live) | Live quotum na de reset opnieuw gemeten: 5.000 resterend (limiet 5.000, gebruikt 0, reset 2026-12-18T08:00Z, geen 429/block); reserve 120 → 4.880 bruikbaar. Alle 541 bewaarde checkpoints hervat in 22 batches van max. 25 (2 testonderdelen + 539 hoofdbatch): 1.956 search + 215 getItem = 2.171 calls hoofdrun (2.179 totaal), 0 fouten, 149 ACCEPT (79 eBay.nl / 70 eBay.de), 69 REVIEW, 193 REJECT, 130 NO_LISTING_FOUND; 0 resterende checkpoints. Add-only import 118 ACTIVE (73 nieuwe onderdelen + 45 extra zichtbare aanbiedingen; 48 eBay.nl / 70 eBay.de; 0 updates, 0 conflicten, 0 gate-afwijzingen); archief 11.167 → 11.285 ACTIVE, NL 7.117 → 7.165, DE 4.050 → 4.120, actieve onderdelen 4.131 → 4.243. Eerste koopmogelijkheden: 15 NL, 70 DE, 73 gecombineerd. Productie na Render-deploy `f5b590dd2f779be8afd2b0f48e5a9467d6efead6` (09:19:39Z): 118/118 nieuwe aanbiedingen PASS, 39/39 retentie PASS, NL 7.605 → 7.620, DE 3.772 → 3.842, gecombineerd 7.618 → 7.691, beide 3.759 → 3.771, alleen NL 3.846 → 3.849, alleen DE 13 → 71, geen van beide 10.862 → 10.789; eBay 13.735 → 13.835 ACTIVE / 6.146 → 6.220 onderdelen; Amazon ongewijzigd 3.600 / 2.180. Live quotum na run 2.830 resterend (09:09:54Z). Tests: Phase 122 9/9, Phase 123 9/9, Phase 124 7/7, `npm run test:gate` 7/7 | PR #439, CI-run `50017838020` 10/10 groen, squash `f5b590dd2f779be8afd2b0f48e5a9467d6efead6`, `PHASE124_LIVE_RESUME_REPORT.md`, `output/phase124/live_results.json`, `output/phase124/live/production_checks.json`, `scripts/phase124_resume_live.mjs`, `scripts/phase124_import_live.mjs`, `scripts/phase124_verify_live_production.mjs`, `scripts/phase124_build_live_results.mjs` |

| 2026-12-18 02:45 | Agent 1 (Fase 125) | Fase 125 (eBay NL/DE Coverage Expansion, Wave 5) afgerond: 750 nieuwe werkvoorraadonderdelen (500 P0, 250 P1, 0 P2; 1.400 Fase 121–124-onderdelen uitgesloten; P2 leeg omdat alle 71 DE-only al onderzocht zijn); 24 opgeslagen NEEDS_EVIDENCE-kandidaten offline geëvalueerd (0 calls; 3 ACCEPT, 21 REVIEW; 3 hersteloffers add-only geïmporteerd). Live: 24 batches van max. 25, 585 onderdelen onderzocht, 2.399 Browse-calls (2.170 search + 229 getItem; 4,10 calls/onderdeel), 140 ACCEPT / 81 REVIEW / 164 REJECT / 200 NO_LISTING_FOUND / 1 DEFERRED_QUOTA, 143 ACTIVE in run store, 162 open checkpoints; quotum 2.500 → 120 run-eind (hermeting 110, reserve 120, geen 429/block). Add-only import 94 ACTIVE (20 eBay.nl + 74 eBay.de; 84 nieuwe onderdelen + 10 extra NL-aanbiedingen; 0 updates/conflicten/gate-afwijzingen); archief 11.285 → 11.379 ACTIVE, NL 7.165 → 7.185, DE 4.120 → 4.194, actieve onderdelen 4.243 → 4.336; 0 upgrades. Eerste koopmogelijkheden: 11 NL, 74 DE, 84 gecombineerd (overlap 1 onderdeel). Productie na Render-deploy `99705838d8356c4018f3ba0f87dc19e64576965f` (02:38:26Z): 94/94 nieuwe aanbiedingen PASS (94 NL + 94 DE pagina's), 157/157 retentie PASS, NL 7.620 → 7.631, DE 3.842 → 3.916, gecombineerd 7.691 → 7.775, beide 3.771 → 3.772, alleen NL 3.849 → 3.859, alleen DE 71 → 144, geen van beide 10.789 → 10.705; eBay productie 13.835 → 13.927 ACTIVE / 6.220 → 6.309 onderdelen; Amazon ongewijzigd 3.600 / 2.180. Fase 124-verschillen verklaard (0 calls): 18 bestaande productierecords op composite key (30 nieuw + 70 DE + 1 offline = 101; gap 2.568 → 2.550) en Analytics-tellerlag 2.179 lokaal vs 2.170 extern (8 pre-completed calls + 2 lag). Tests: Phase 125 7/7, Phase 122 9/9, Phase 124 7/7, `npm run test:gate` 7/7 | PR #443, CI-run `50209865482` 10/10 groen, squash `99705838d8356c4018f3ba0f87dc19e64576965f`, `PHASE125_EBAY_DUAL_MARKET_WAVE5_REPORT.md`, `output/phase125/**`, `scripts/phase125_*.mjs`, `tests/phase125_dual_market_wave5.test.js` |

| 2026-12-18 03:33 | Agent 1 (Fase 126) | Fase 126 (Complete Wave 5 & Dual-Market Growth) uitgevoerd onder bewezen quotumblokkade: live Browse-quotum om 03:23Z gemeten op 100 resterend (limiet 5.000, count 4.900, reset 08:00Z, 0× HTTP 429) tegen reserve 120, dus **0 live Browse-calls** en geen nieuwe werkvoorraad (selectie 0; Fase 121–125 exclusie 2.150). 585 Fase 125-checkpoints overgeslagen; 162 open P1-checkpoints geladen, gecontroleerd en bewaard als `PENDING_QUOTA` (162 × `EBAY_NL:DE` + 162 × `EBAY_DE:DE`, 324 open queries, 0 live hervat/afgerond). Offline hergebruik bestaand bewijs: 21 kandidaten op 9 open onderdelen (17 opgeslagen NEEDS_EVIDENCE + 4 registerdetails) → 21 REVIEW/NEEDS_EVIDENCE, 0 ACCEPT, 0 REJECT, 0 calls; resterende gaps zijn productidentiteit/MPN/modelcorroboratie en DE-levering. Archief ongewijzigd 11.379 ACTIVE / 4.336 onderdelen; add-only import 0 wijzigingen; 251/251 bestaande ACTIVE behouden via archief + productie-snapshot. Amazon geen nieuwe geautoriseerde bron: 3.600 / 2.180 ongewijzigd; 29 bestaande registeraanbiedingen op 20 open onderdelen hebben 0 DE-levering; 2 eerder verwerkte owner-release 120a1-kandidaten blijven `ALREADY_ACTIVE`/bestaande ACTIVE behouden. Productie na PR #445 squash `94dd799d154b519532ed1ae22fd12edd4debd85d` (deploy 03:33:03Z): NL 7.631, DE 3.916, gecombineerd **7.775** (delta 0), alleen NL 3.859, alleen DE 144, beide 3.772, geen van beide 10.705; eBay 13.927 ACTIVE / 6.309 onderdelen; 162 NL + 162 DE open-checkpointpagina's gecontroleerd (162/162 PASS; geen DE-kooplink/badge op NL-only onderdelen); 251/251 retentie PASS. Tests: Phase 126 6/6, Phase 125 7/7, `npm run test:gate` 7/7; CI-run `50216932818` 10/10 groen | PR #445, squash `94dd799d154b519532ed1ae22fd12edd4debd85d`, `PHASE126_DUAL_MARKET_COVERAGE_GROWTH_REPORT.md`, `output/phase126/**`, `scripts/phase126_*.mjs`, `tests/phase126_dual_market_growth.test.js` |

| 2026-12-19 01:20 | Agent 1 (Fase 127 Affiliate Click Recovery) | Affiliate Click Recovery & Conversion Optimization afgerond. Omslagpunt 8–16 nov: GA-instorting 42→3 op 13 nov volledig door einde localhost-testverkeer (388/416 sessies localhost; productie www stabiel 3–9/dag; 0 GA affiliate_click); officiële dagreeks 8–16 nov niet beschikbaar. Historische eerste-partijkliks t/m 16 dec: 2.878 echt (2 test uitgesloten; Amazon 2.852, eBay 26), 82 direct (2,85%) vs 2.796 zoek (97,15%). Fixes: same-market zoekfallback verborgen op onderdeelpagina's, overige fallback in `<details data-search-options="collapsed">` (157 zoeklinks ingeklapt op 21 pagina's; 8 same-market zoeklinks verwijderd op 6 NL-onderdelenpagina's), onderhoudsonderdelen geprioriteerd op alle 20 prioriteitsmodelpagina's, automatisering uit GA geweerd (`WEBDRIVER_FLAG`/`AUTOMATION_USER_AGENT`/`HIDDEN_PAGE`) en `_spec`-companion gededupliceerd. Productie na PR #447 squash `aced3a04c9a62469b19e94ded69e1f5ed16807e2` (CI-run `50420067259` 10/10 groen) en release-log PR #448 squash `2c6bc1cbcfdd3de98cf029db050302d1d34d4b35` (deploy 01:20Z): 39/39 auditpagina's HTTP 200, 1.018 ankers (749 direct/269 zoek), 861 zichtbaar (749 direct/112 zoek), 157 ingeklapt, 0 direct ingeklapt; dekking identiek 7.775 uniek (NL 7.631, DE 3.916, beide 3.772, alleen NL 3.859, alleen DE 144), Amazon 2.180 onderdelen/3.579+154 aanbiedingen, eBay 6.309 onderdelen, 17.527 ACTIVE totaal. Tests: Phase 127 7/7, phase56b 12/12, phase118 8/8, `npm run test:gate` 7/7. Geen bewezen stijging echte bezoekersklikken geclaimd; officiële PartnerNet/EPN-dagdata en Render-logs niet beschikbaar (API 401) | PR #447 + PR #448, squash `2c6bc1cbcfdd3de98cf029db050302d1d34d4b35`, `AFFILIATE_CLICK_RECOVERY_REPORT.md`, `output/affiliate_click_recovery/baseline_before.json`, `output/affiliate_click_recovery/after.json`, `scripts/affiliate_click_recovery_audit.mjs`, `tests/affiliate_click_recovery.test.js` |

| 2026-12-20 01:25 | Agent 3 (Fase 128 Site-audit) | Site-audit verbeteringen geïmplementeerd op `freebuff/site-audit-improvements`: Tailwind v4 `@config` + herbouwde CSS, responsieve headers (NL home/model/onderdeel en DE horizontaal scrollbare nav), skip-links/focus-visible, zoeklabel/ARIA-combobox, compacte cookiebalk (153–155px mobiel) met nieuwe NL/DE-copy, OG/Twitter/theme-color, JSON-LD-array, hreflang op onderdeelpagina's achter DE-gate, datakwaliteitbadge niet groen bij LOW, H2-badges buiten H2; titels ingekort voor categorie/DE-home/onderdeelpagina's. Gerichte tests groen (o.a. phase56a/56d/56e/56i, de4/de6, phase41/34, ux, sitewide, phase79, wave8m, phase104b, wave9a), `npm run test:gate` groen; pre-existing failures op `main`: `de8_indexation_growth` (3085 vs 3069) en `phase34b_cleanup` (Search CTA free-text). Open: paginering lange lijsten, CSP enforcing, cacheheaders | `css/**`, `index.html`, `server.js`, `src/components/**`, `src/i18n/messages/de-DE.js`, `og-image.png`, screenshots `output/site_audit/after-*.png` |

| 2026-12-20 01:52 | Agent 3 (Fase 128 Site-audit) | Release afgerond: PR #451 (head `f1312211e47362b9acbe45cb94df6c7728eb65e0`, squash `428b49687685f9b446d0f783f31f7fef7cbfba67`) en PR #453 (og-image allowlist, head `03b00913598cc5cef2fcad0468f4e05a568a5699`, squash `bb53cd43a8a5be7a4c640b3c0e81b19d288acd23`); CI 10/10 groen per PR. Productie `bb53cd43` (deploy 01:51:17Z): 23/23 eigen controles groen (home, CSS, onderdeel `11231602050`, model `ms-260`, categorie `kettingzagen`, `/de/`, `/og-image.png` 200 `image/png` 463.288 bytes) en `de4_production_verification` 62/62 met `DE_INDEX_APPROVED=true`. Open: paginering/inklappen lange lijsten, CSP enforcing, langere cacheheaders | PR #451, PR #453, `docs/RELEASE_MERGE_PROTOCOL.md` |
