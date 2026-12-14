# Wave 10D — Commercial Evidence Expansion & Parallel Agent Coordination

**Datum:** 2026-12-14
**Uitgangspunt:** `main` op `9bb1e55` (Wave 10C + Fase 115/115B van de parallelle agent)
**Branch:** `freebuff/3bf727302c64121fb383f69f`
**Productie:** <https://www.stihldecoder.nl> · Render-service `stihl-decoder`
**Eerste squash-merge:** `d73ad9c04d4efd17c8bf351b74ad0a0fe4337562` (PR #396)

---

## 1. Samenvatting

Wave 10D doet drie dingen en laat één ding expliciet liggen.

1. **Het bewijs is per onderdeel gegroepeerd, niet per afgewezen ASIN.** Alle **9.023**
   archiefcontroles zijn opnieuw gelezen: **2.158** onderdelen, **7.472** unieke ASIN's.
   **2.033** onderdelen hebben meer dan één ASIN en **72** onderdelen hebben een afgewezen
   én een bruikbaar alternatief ASIN. Een eerder afgewezen ASIN schrijft daarmee geen
   STIHL-onderdeel meer af.
2. **De ontbrekende bewijsvelden zijn per rij gemeten en aangeleverd.** Van de 9.023 rijen
   heeft **7.051** een merk, **4.960** een onafhankelijke bron-URL, **4.449** een
   vastgelegde Nederlandse bestemming en **234** een gevalideerde GTIN. Een waargenomen
   fabrikantonderdeelnummer staat er bij **7**. Dat laatste is het grootste gat na de
   ASIN-relatie.
3. **De commerciële werkvoorraad is in de volgorde van de eigenaar gezet** (geen kooplink,
   eBay zonder Amazon, NL zonder DE, GSC-modellen, onderhoud, reparatie, servicekits) en
   als **400 bewijsrijen** aangeleverd in de veldnamen van de bestaande
   eigenaarreleasedocumenten. De Fase 116-agent kan die rijen direct herbeoordelen zodra
   het herstelde matchingbeleid op `main` staat.
4. **Er is niets geactiveerd.** De centrale Amazon-matchingregels, `TwoGateVerifier` en de
   eigenaarreleases zijn niet aangeraakt: die horen bij Fase 116 en die fase was op het
   moment van deze wave nog niet gemerged. De commerciële stand is daarom gelijk gebleven:
   **3.475** Amazon, **13.650** eBay, **7.545** unieke koopbare onderdelen NL, **3.755** DE.

De privékennisbank is deze keer **daadwerkelijk geverifieerd** in de cloud (run
`49409200743`, geen eBay-calls): status `READY`, 16 manifestbestanden, 4.749
evidencerecords, **151 OEM-nummers**, **302 modelrelaties** en **0 GTIN-relaties**.

De geplande eBay-dagrun is onderzocht en levert een harde tegenvaller: de workflow
`dual-market-expansion.yml` is **nooit** door zijn eigen cron gestart. Van de elf runs zijn
er elf handmatig. Zie §9.

---

## 2. Afbakening en afstemming met Fase 116

De opdracht splitst het werk in twee agents. Deze wave heeft zich aan die grens gehouden:

| Onderdeel | Eigenaar | Wat Wave 10D deed |
|---|---|---|
| `AMAZON_LISTING_COMPATIBLE`, `TwoGateVerifier`, centrale matchingregels | Fase 116 | **niet gewijzigd** (Fase 116 is om 22:56Z alsnog gemerged: PR #397, `fdeecec`) |
| Herbeoordeling van de 184 bijna-kandidaten | Fase 116 | niet opnieuw uitgevoerd; wel aanvullend bewijs geleverd |
| De 29 runtime-overlay-aanbiedingen | Fase 116 | niet opgeschort, niet gewijzigd |
| Eigenaarreleases (max. 15) | bestaande procedure | geen nieuw releasedocument gemaakt |
| Nieuwe kandidaten en bewijsdata | Wave 10D | **geleverd** in `output/wave10d/` |
| Kennisbankverificatie | Wave 10D | uitgevoerd (§8) |
| eBay-dagruncontrole | Wave 10D | uitgevoerd (§9) |

De branch is twee keer met `main` gesynchroniseerd (vóór de eerste merge en vóór het
rapport). Er is geen regel versoepeld en geen bestaande ACTIVE-aanbieding verwijderd.

---

## 3. Meetpunten

Live gemeten via `/api/database-monitor/coverage.json` om **22:13Z** (vóór) en **22:35Z**
(na de deploy). De bewijsmeting komt uit
`node scripts/wave10d_commercial_evidence_expansion.mjs`, dat dezelfde archieven leest als
de engine en niets schrijft buiten `output/wave10d/`.

| Meetpunt | Wave 10C | Wave 10D | Verschil |
|---|---:|---:|---:|
| Archiefrijen gemeten | 9.023 | 9.023 | 0 |
| Unieke onderdelen in het archief | 2.158 | 2.158 | 0 |
| Unieke ASIN's in het archief | niet gemeten | **7.472** | nieuw meetpunt |
| Onderdelen met meer dan één ASIN | niet gemeten | **2.033** | nieuw meetpunt |
| Onderdelen met een afgewezen én alternatief ASIN | niet gemeten | **72** | nieuw meetpunt |
| Rijen met een merk | 7.051 | 7.051 | 0 |
| Rijen met een onafhankelijke bron-URL | 4.960 | 4.960 | 0 |
| Rijen met vastgelegde NL-bestemming | 4.449 | 4.449 | 0 |
| Rijen met een gevalideerde GTIN | 234 | 234 | 0 |
| Unieke GTIN's | 234 (geteld per rij) | **211** | correctie |
| GTIN's op twee onderdelen (conflict) | niet gemeten | **0** | nieuw meetpunt |
| GTIN's die NL en DE verbinden | niet gemeten | **23** | nieuw meetpunt |
| Rijen met een waargenomen fabrikantonderdeelnummer | niet gemeten | **7** | nieuw meetpunt |
| Kandidaten die alleen op de ASIN-relatie wachten | 184 | **338** (295 onderdelen) | zie §5 |
| ACTIVE Amazon-aanbiedingen | 3.475 | 3.475 | 0 |
| ACTIVE eBay-aanbiedingen | 13.650 | 13.650 | 0 |
| Unieke koopbare onderdelen NL | 7.545 | 7.545 | 0 |
| Unieke koopbare onderdelen DE | 3.755 | 3.755 | 0 |

**Waarom 338 en niet 184.** Wave 10C telde de kandidaten die *alle* andere voorwaarden
haalden en daarna alleen op de ASIN-relatie stukliepen, gemeten over een eigen selectie.
Wave 10D telt streng: elke rij waarvan *elk* blokkerend reden een ASIN-relatiereden is.
Dat zijn 226 rijen met `INDEPENDENT_ASIN_RELATION_UNSUPPORTED` en 112 met
`INDEPENDENT_ASIN_CORROBORATION_MISSING`, samen 338 rijen op 295 onderdelen. De 184 van
Wave 10C blijft de strengere deelverzameling; 338 is de volledige groep die met één
bewijsstuk verder kan.

---

## 4. Nieuwe productkandidaten

Er is geen nieuwe netwerkbron bijgekomen: Amazon Creators API heeft nog geen referenties,
SiteStripe-batch ontbreekt en de leveranciersfeed is niet geconfigureerd. Nieuwe kandidaten
komen daarom uit de bestaande archieven, op een manier die Wave 10C niet gebruikte:

| Herkomst | Uitkomst |
|---|---|
| Tweede en volgende ASIN per onderdeel (zelfde archief) | **2.033** onderdelen met meer dan één ASIN |
| Waarvan met een afgewezen ASIN én een alternatief | **72** onderdelen |
| ASIN's in het archief die in géén eigenaarreleasedocument staan | **7.445** van 7.472 (27 staan er wel in) |
| Onderdelen met meer dan één ASIN in hetzelfde marktplaatsbestand | 2.033 |
| Marktplaatscombinaties met een eigen ASIN | 2.158 onderdelen × NL/DE waar gemeten |

De 72 onderdelen met een afgewezen én een alternatief ASIN zijn de directe winst: daar is
de afwijzing een eigenschap van één aanbieding, niet van het onderdeel. Voorbeeld: voor
`11356401703` staan zes alternatieve ASIN's in het archief naast de eerder beoordeelde rij.

De 7.445 ASIN's buiten de releases zijn geen automatische activaties. Het zijn de
productvermeldingen waaruit Fase 116 kan kiezen; elke rij houdt zijn eigen bewijs en zijn
eigen ontbrekende velden.

---

## 5. Kandidaten waarvoor bewijs is aangevuld

Per rij is gemeten welk bewijsveld gevuld is. Dit is de stand over alle 9.023 rijen:

| Bewijsveld | Gevuld | Ontbreekt |
|---|---:|---:|
| Producttitel | 9.023 | 0 |
| Merk | 7.051 | 1.972 |
| Onafhankelijke bron-URL (onderdeelniveau) | 4.960 | 4.063 |
| Levering NL met vastgelegde bestemming | 4.449 | 4.574 |
| Gevalideerde GTIN | 234 | 8.789 |
| Waargenomen fabrikantonderdeelnummer | **7** | **9.016** |
| Levering DE | 0 | 9.023 |

Twee conclusies:

- **Het onderdeelnummer is het echte tweede gat.** De archieven bewaren de producttitel en de
  technische tabel, maar de technische tabel noemt zelden een `artikelnummer`/`MPN`-veld.
  Een MPN uit de titel overnemen zou een waargenomen waarde verzinnen; dat is niet gedaan.
- **Levering DE komt in het archief niet voor.** De Duitse leveringsdekking in productie
  (1.837 Amazon-aanbiedingen) komt uit een ander pad dan deze archiefcontroles. Dat is geen
  tegenspraak, maar het betekent dat de archiefmeting geen DE-bewijs kan leveren en dat ook
  niet claimt.

---

## 6. GTIN- en fabrikantrelaties

De 234 GTIN-rijen zijn als startpunt gebruikt, niet als bewijs:

| Uitkomst | Aantal |
|---|---:|
| Rijen met een gevalideerde GTIN | 234 |
| Unieke GTIN's | 211 |
| GTIN's die aan meer dan één onderdeel hangen (conflict) | **0** |
| GTIN's die hetzelfde onderdeel in NL en DE verbinden | **23** |
| GTIN's in de privékennisbank | **0** |

Nul conflicten betekent dat de 211 GTIN's onderling consistent zijn: geen enkele GTIN wijst
twee verschillende canonieke onderdelen aan. De 23 NL/DE-GTIN's zijn de eerste Groep-B-
kandidaten, want daar is de productidentiteit marktoverschrijdend gelijk.

De keten stopt bij de bron: geen enkele onafhankelijke bron in de repo of in de kennisbank
noemt een GTIN. Een GTIN uit alleen de Amazon-pagina zou de kooplink zichzelf laten
bewijzen. Daarom is er geen GTIN-keten geactiveerd en is er geen GTIN verzonnen.

---

## 7. Commerciële prioriteit per onderdeel

Elk van de 2.158 onderdelen is in de volgorde van de eigenaar geclassificeerd. Een onderdeel
houdt alle labels en krijgt het laagste nummer als hoofdprioriteit.

| Prioriteit | Onderdelen | Betekenis |
|---|---:|---|
| 1. Geen enkele directe kooplink | **24** | geen productielink en geen eBay-aanbieding |
| 2. eBay-dekking zonder Amazon | **196** | wel een eBay-link, geen Amazon-link |
| 3. NL-dekking zonder DE | **179** | wel NL, geen DE |
| 4. GSC-prioriteitsmodel | **800** | onderdeel hoort bij een van de 25 GSC-modellen |
| 5. Onderhoudsonderdeel | **21** | filter, bougie, ketting, riem, accu |
| 6. Reparatieonderdeel | **76** | carburateur, cilinder, ontsteking, lager, pakking |
| 7. Officiële servicekit | **0** | geen enkele archiefsectie is als servicekit gelabeld |

De 24 onderdelen zonder enige kooplink zijn de scherpste eerste-koopkansen. De GSC-groep is
het grootst: 800 onderdelen horen bij een model waar de site al verkeer heeft. De
belangrijkste modellen met archiefbewijs:

| Model | Onderdelen in catalogus | Met archiefbewijs |
|---|---:|---:|
| 044 | 343 | 135 |
| MS 230 | 280 | 131 |
| MS 250 | 276 | 130 |
| 046 | 308 | 125 |
| MS 440 | 277 | 124 |

De classificatie is een werkvoorraadroute, geen bewijs. Zij verandert geen oordeel en staat
los van de matchingregels.

---

## 8. Private cloudkennisbank — daadwerkelijk uitgevoerd

De bestaande geautoriseerde route is gebruikt in verificatie- en importmodus, zonder
eBay-calls: workflow `wave10d-knowledge-verification.yml`, run **`49409200743`**, conclusie
**success**. De workflow doet niets anders dan de bestaande scripts draaien en de meting
vastleggen.

| Controle | Uitkomst |
|---|---|
| Deploy-keytoegang (`KNOWLEDGE_BANK_DEPLOY_KEY`) | ✅ private repo `gel2701/stihl-knowledge-bank-derived` uitgecheckt |
| Status kennisbank | **READY** (cloud-checkout) |
| Manifestbestanden | 16 |
| Hashcontrole | 16 gecontroleerd: 0 drift, 0 ontbrekend, 0 onleesbaar, 16 `source_manifest_only` |
| Evidencerecords | **4.749** (0 ongeldig) |
| Bruikbaar als bewijs | **1.720** |
| Nog niet gecorroboreerd | **3.029** |
| OEM-nummers | **151** — geïmporteerd als `UNVERIFIED_SOURCE_FACT` |
| GTIN-relaties | **0** |
| Modelrelaties | **302** |
| eBay-API-calls in deze run | **0** |

Twee eerlijke kanttekeningen:

- De manifestcontrole meldt **0 hash-matches** omdat alle 16 bestanden als
  `source_manifest_only` zijn vastgelegd: er is geen afgeleide hash om te vergelijken. De
  controle bewijst dus leesbaarheid en volledigheid van het manifest, niet de gelijkheid van
  de afgeleide bestanden.
- **Een verzameld feit is geen bewijs** (AGENTS.md §9). De 151 OEM-nummers en 302
  modelrelaties zijn geïmporteerd als bronfeit; zij activeren geen aanbieding en vervangen
  geen ontbrekend bewijs. De kennisbank levert ook **geen enkele GTIN**, dus §6 blijft
  gesloten.

Vastgelegd in `output/wave8i/wave10d_knowledge_verification.json` (commit `3f41983` op de
featurebranch, aangemaakt door de workflow zelf).

---

## 9. Autonome eBay-dagrun — gemeten, en het is een defect

De opdracht vraagt de eerstvolgende reguliere geplande dagrun te controleren. Die is er
niet, en dat is zelf de bevinding:

| Controle | Uitkomst |
|---|---|
| Cron in `dual-market-expansion.yml` | `30 8 * * *`, `42 11 * * *`, `47 14 * * *` |
| Workflowstatus in GitHub | `active` |
| Ooit een run met `event: schedule` voor deze workflow | **0** |
| Alle runs van deze workflow | **11**, alle elf `workflow_dispatch` |
| Runs op 14 december | 1: handmatige dispatch om **12:05Z**, conclusie **failure** |
| Andere geplande workflows vandaag | wél gestart (DE evidence refresh 04:20Z, GSC 22:04Z, 109G 13:56Z) |
| Dubbel quotum verbruikt door Wave 10D | **0** — geen batch gestart |

De scheduler van GitHub werkt in deze repository dus wel, maar niet voor deze workflow. De
drie cronregels zijn nooit afgegaan sinds de workflow op 13 december werd aangemaakt. Zolang
dat zo blijft, is er geen "reguliere dagrun" om een ledger, een quotumvenster, een
automatische PR of een merge aan te toetsen.

Wat er daardoor **niet** bewezen is: schedule-trigger, dagrun-ledgerrecord, quotumvenster,
GitHub App-authenticatie in een geplande run, automatische PR, native CI en auto-merge van
een geplande run. Dat wordt hier niet als geslaagd gerapporteerd.

Eerstvolgende controle: de cron van **15 december 08:30Z**. Blijft `event: schedule` dan
weer uit, dan is de cron zelf het probleem en niet de quota. De idempotente guard
(`scripts/check_daily_ebay_run_guard.mjs`) voorkomt intussen dubbele batches; daarom is er
in deze wave geen inhaalrun gestart.

---

## 10. Wat is aangeleverd voor Fase 116

| Bestand | Inhoud |
|---|---|
| `output/wave10d/wave10d_candidate_delivery.json` | 400 bewijsrijen in de veldnamen van de eigenaarreleasedocumenten, met `evidence_filled`, `evidence_missing` en `alternative_asins` |
| `output/wave10d/wave10d_commercial_evidence_expansion.json` | volledige meting: status, redenen, prioriteiten, GTIN-analyse, ASIN-groepen |
| `output/wave10d/wave10d_commercial_evidence_expansion.md` | dezelfde meting als leesbaar overzicht |
| `src/affiliate/AmazonEvidenceExpansion.js` | de pure groepering en meting (geen regel, geen activatie) |
| `scripts/wave10d_commercial_evidence_expansion.mjs` | reproduceerbare meting, 11 seconden |
| `tests/wave10d_commercial_evidence_expansion.test.js` | 7 tests |

De 400 rijen zijn niet willekeurig: eerst de rijen met een alternatief ASIN, dan de rijen die
alleen op de ASIN-relatie wachten. Van de 8.909 niet-afgewezen rijen is dat de kop van de
lijst; het bestand meldt zelf `rows_available` en `rows_capped`, zodat niemand denkt dat 400
het totaal is.

Het pakket bevat **geen** oordeel. `measured_not_activated: true` staat in het bestand en de
`status`-waarden komen uit de bestaande engine, niet uit een nieuwe regel.

---

## 11. Commerciële groei

| Doel | Stand 22:35Z | Afstand | Wat nodig is |
|---|---:|---:|---|
| 3.500 ACTIVE Amazon | 3.475 | 25 | Fase 116-matchingbeleid + één release |
| 4.000 ACTIVE Amazon | 3.475 | 525 | idem, meerdere releases |
| 15.000 ACTIVE eBay | 13.650 | 1.350 | werkende dagrun + quotum |
| 8.000 unieke koopbare onderdelen NL | 7.545 | 455 | Amazon- en eBay-dekking samen |
| 4.000 unieke koopbare onderdelen DE | 3.755 | 245 | DE-leveringsbewijs per aanbieding |

**Nieuwe daadwerkelijk gepubliceerde Amazon-aanbiedingen: 0.**
**Nieuwe daadwerkelijk gepubliceerde eBay-aanbiedingen: 0.**
**Nieuwe eerste koopmogelijkheden NL en DE: 0.**

Dat is geen procesfout maar een grens: Amazon-activatie wacht op het herstelde
matchingbeleid van Fase 116 en op de bestaande eigenaarrelease (max. 15), en de eBay-dagrun
is nooit door zijn cron gestart. Wave 10D heeft daar niets aan verzonnen en niets
tegenover elkaar weggezet.

**Nagemeten om 23:12Z, na de merge van Fase 116 (PR #397 en #400):** Amazon staat op
**3.574** ACTIVE (was 3.475) en de overlay op **128** aanbiedingen. Die +99 zijn activaties
van de Fase 116-agent, niet van Wave 10D; ze staan hier alleen zodat de nulstand van deze
wave niet met de latere stand wordt verward. NL (7.545) en DE (3.755) zijn gelijk gebleven.

---

## 12. Resterende blokkades

1. **Fase 116 is ná deze meting gemerged.** Op het moment van meten en van de eerste merge
   bevatte `main` Wave 10C plus Fase 115/115B, zonder `AMAZON_LISTING_COMPATIBLE`. Om
   22:56Z is PR #397 (`fdeecec`) gemerged en staat het praktische matchingbeleid (Route A/B)
   wel op `main`. De meting in dit rapport is dus gedaan onder de regels van vóór die merge;
   de herbeoordeling van de 338 rijen is nu werk voor de eigenaar van Fase 116.
   Zonder beheerstoegang tot Render kan deze wave geen eigenaarrelease uitvoeren; de
   activatie zelf blijft dus open.
2. **Geen Amazon Creators API-referenties.** Zonder `AMAZON_CREATORS_CLIENT_ID` en
   `AMAZON_CREATORS_CLIENT_SECRET` komt er geen nieuwe ASIN bij.
3. **Geen waargenomen fabrikantonderdeelnummer in 9.016 rijen.** Dit is het grootste
   bewijsgat na de ASIN-relatie en vraagt een leveranciersfeed of SiteStripe-data, niet een
   nieuwe regel.
4. **Geen GTIN in enige onafhankelijke bron.** De kennisbank meldt 0 GTIN's; de bronledger
   heeft geen GTIN-veld.
5. **De eBay-cron start niet.** Zie §9.
6. **Geen beheerstoegang tot Render.** `/var/data` (queue, overlay, dagrun-ledger) blijft
   onleesbaar zonder beheer-token; daarom zijn alle uitspraken over productie gedaan via de
   publieke coverage-API.

---

## 13. Release

| Onderdeel | Waarde |
|---|---|
| Branch | `freebuff/3bf727302c64121fb383f69f` |
| Head vóór merge | `59dd8038a229e488af5af13863e13886610623b9` |
| PR | #396 |
| CI | 11 checks: quality-gate, 6 × node-contract-shard, node-contract-tests, trust-audit, browser-e2e, verify-knowledge-bank — alle groen |
| Squash-merge | `d73ad9c04d4efd17c8bf351b74ad0a0fe4337562` |
| Merge-methode | squash, geen bypass, geen Codex Review |
| Deploy | `d73ad9c`, `/api/version` meldt dezelfde commit |
| Productie na deploy (22:35Z) | Amazon 3.475 (NL 1.638 / DE 1.837), 2.173 unieke Amazon-onderdelen, overlay 29 met `overlay_rejected: 0`, eBay 13.650, NL 7.545, DE 3.755 |
| Kennisbankrun | `49409200743` — success, 0 eBay-calls |
| Docs-PR | #398, squash `634a97cae3099bfb52b1bee30ba4eb502775a635` |
| Deploy na het rapport | `634a97c`, `/api/version` meldt dezelfde commit om 22:46Z |
| Productie na het rapport (22:46Z) | gelijk: 3.475 Amazon, 13.650 eBay, 7.545 NL, 3.755 DE, overlay 29 met `overlay_rejected: 0`, `/database-monitor/` HTTP 200 |

Gerichte lokale tests: `node --check` op beide nieuwe bestanden,
`tests/wave10d_commercial_evidence_expansion.test.js` (7 tests),
`npm run test:gate`. De volledige suite draait in CI, niet lokaal.

De productiestand is na de deploy gelijk aan de meting ervoor: deze wave publiceert en
verwijdert niets.
