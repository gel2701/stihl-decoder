# Fase 109G — Autonomous Affiliate Growth Engine

**Status:** batch, runner en statusoverzicht gebouwd en getest (10/10 nieuwe tests, 66/66 Phase 109-suites).
**Productiemeting:** **0 nieuwe activaties in deze omgeving.** Er zijn hier geen eBay-credentials en geen
`/var/data`, dus de live-batch kon niet draaien. Alle cijfers hieronder zijn gemeten op de repository-data
en op de tests; geen enkel cijfer is een schatting van opbrengst.

## 1. Wat er echt anders is dan 109F

109F koos zijn verkopers met de hand in code. 109G leidt elke route af uit de **productiestore**:

| Bron | Regel | Uitkomst (repository-data) |
|---|---|---|
| `ebay_offers.json` | verkoper met ACTIVE-link op die marktplaats, nog nooit als route gebruikt | **888** kandidaatparen (NL 684 / DE 204) |
| idem, NL | ≥ 6 bewezen unieke onderdelen | **30** routes |
| idem, DE | ≥ 6 onderdelen met **bewezen NL-levering** | **30** routes |
| `parts_catalog.json` | 4-cijferige familie met open onderdelen, prefix nog niet gesweept, geen kleding | **20** families, **2.973** open onderdelen |

Plan: **222 zoekpagina's** (NL 111 / DE 111; 90 verkoperpagina's + 21 OEM-pagina's per marktplaats),
**62 routegroepen**, validatie 0 ongeldig / 0 gaten / 0 overlap / 0 dubbel. De 42 prefixen van
109B/109E/109F en alle 92 verkoperparen van 109B/109D/109E/109F zijn uitgesloten; een test bewijst dat.

GSC: **636** prioriteitsonderdelen zonder kooplink, 100 per run. Amazon: **3.579** records,
**3.446** ACTIVE, **75** inactive records die de bestaande leveringspoort nu wél halen, en **58**
geblokkeerd (4 shipping, 1 niet-1:1, 19 research, 34 suspended). 109G activeert die 75 niet zelf:
activatie blijft bij het bestaande geautoriseerde pad. De audit rapporteert ze alleen, met hun bewijs.

## 2. Bewijs automatisch aanvullen

De 539 NEEDS_EVIDENCE-kandidaten worden nu **op kosten gesorteerd** voordat er iets wordt gekocht:

| Tier | Betekenis | Calls |
|---|---|---|
| `COVERED_BY_ACTIVE` | onderdeel heeft al een kooplink | 0 |
| `STORED_DETAIL_READY` | bruikbaar opgeslagen detail voor deze marktplaats | 0 |
| `SHARED_PART_EVIDENCE` | detail van hetzelfde onderdeel en dezelfde marktplaats | 0 |
| `SHIPPING_EVIDENCE_STORED` | bevestigde NL-levering al opgeslagen | 0 |
| `NEEDS_GET_ITEM` | één productdetail nodig | 1 |
| `NO_ITEM_REFERENCE` / `KNOWN_UNAVAILABLE` | geen listingreferentie of dood | 0 |

Een kandidaat zonder eigen listingreferentie activeert nu uit het opgeslagen detail van hetzelfde
onderdeel op dezelfde marktplaats. Dat is getest: **0 getItem-calls, 1 activatie**, en de link wijst naar
die bestaande listing. Alle poorten blijven ongewijzigd: MPN, Two-Gate, NL-verzending, affiliate,
marktplaats. `REJECTED` blijft gereserveerd voor aantoonbaar onjuiste of tegenstrijdige matches.

## 3. Autonome batchrunner

- **Eén batch tegelijk:** bestandsslot met atomaire `wx`-creatie, eigenaar en TTL van 6 uur. Een levende
  tweede run krijgt `LOCK_HELD_BY_ACTIVE_BATCH`; alleen een verlopen slot wordt overgenomen.
- **Hervatten:** `autonomous_state.json` + de bestaande checkpoints. Een herstart gaat verder, niet opnieuw.
- **Quotum:** de bestaande 500-calls reserve blijft. Bij een leeg quotum stopt de run of wacht hij tot de
  reset (`--wait-for-quota`, standaard uit, max 2 wachttijden).
- **Stoppen:** HTTP 429, geheugenlimiet, fout, kill-switch en doel bereikt.
- **Structureel nul rendement:** drie batches zonder één nieuwe kooplink → plan herbouwen met de afgewerkte
  routes uitgesloten; daarna zonder nieuwe routes stoppen. Geen blind doorverbruiken.
- **Geen nieuwe betaalde resource.** De productie-batch draait op de bestaande Render-shell met
  `--mode autonomous`; de GitHub-workflow doet standaard alleen plan + status.

## 4. Live-status

`output/phase109g/live_status.json` (op Render `/var/data/phase109g/live_status.json`) met: huidige batch
en status, nieuwe eBay-links per marktplaats, nieuwe unieke koopbare onderdelen, Amazon-activaties,
beschikbaar quotum, onderzochte en resterende kandidaten, opgeloste bewijsblokkades, afstand tot 7.500 en
de stop- of hervatreden.

Uitlezen kan met `--mode status` of via **`GET /intern/affiliate-status`**. Die route gebruikt dezelfde
beheerderssleutel als het interne dashboard (`INTERNAL_DASHBOARD_KEY` / `ADMIN_AUDIT_KEY` / `ADMIN_KEY`),
faalt gesloten met 503 zonder sleutel, geeft 401 bij een foute sleutel en is nooit indexeerbaar.

## 5. Baseline en afstand

De opgegeven productiebaseline is **6.583** unieke koopbare onderdelen; de afstand tot 7.500 is **917**.
Het plan leest daarnaast **324** bewaarde NEEDS_EVIDENCE-kandidaten en **36** bewezen zoekpagina's uit
de checkpoints, zodat geen afgewerkte pagina opnieuw wordt gepland.
De reconciliatie in deze omgeving meet **3.554** (1.794 eBay + Amazon) omdat hier de repository-archiefstore
wordt gelezen en niet de Render-schijf. Dat verschil is een omgevingsverschil, geen daling: de
reconciliatie geeft `environment_scope` en `persistent_*`-velden mee, en de live-status op Render leest de
persistente store.

## 6. Verificatie

| Check | Resultaat |
|---|---|
| `tests/phase109g_autonomous.test.js` | **10/10** |
| Alle Phase 109-suites (109 … 109G) | **67/67** |
| Stage A `check_affiliate_consistency.mjs` | groen, 0 unauthorized ACTIVE |
| Stage B `affiliate_quality_gate.test.js` | groen |
| Planvalidatie | 222 pagina's, 62 groepen, 0/0/0/0 |
| Twee bestaande tests bijgesteld | 109E-8 en 109F-7/8 asserten nu de invariant in plaats van een oude telling, omdat main meer checkpoints en 75 Amazon-records met bevestigde levering heeft |
| `--mode reconcile` | 7.894 offers, 0 dubbele composietsleutels, piek-RSS 102 MB |

## 7. Productieopdracht

```bash
cd /opt/render/project/src && node scripts/phase109_ebay_expansion.mjs --mode reconcile
cd /opt/render/project/src && node scripts/phase109_ebay_expansion.mjs --mode build_109g_plan
cd /opt/render/project/src && node scripts/phase109_ebay_expansion.mjs --mode autonomous --phase 109g --max-batches 6 --max-calls 500 --max-sweeps 25 --max-gsc-parts 100 --max-shipping-recoveries 25 --safety-margin 500 --wait-for-quota --memory-budget-mb 512 --max-extra-rss-mb 150 --memory-limit-mb 2048 --memory-headroom-mb 256
cd /opt/render/project/src && node scripts/phase109_ebay_expansion.mjs --mode status --phase 109g
```

De batch schrijft naar de persistente store en checkpoints; `--mode status` toont daarna de gemeten
opbrengst. Zonder `--wait-for-quota` stopt de run bij de quotumgrens en hervat de volgende start vanaf
het checkpoint.

## 8. Wat niet is gemeten

Nieuwe ACTIVE-links, nieuwe unieke koopbare onderdelen, opgeloste bewijsblokkades en calls per nieuwe
kooplink zijn **niet** gemeten: daarvoor is een run met eBay-credentials op de persistente store nodig.
De velden staan klaar in `run_metrics` en in `live_status.json`.
