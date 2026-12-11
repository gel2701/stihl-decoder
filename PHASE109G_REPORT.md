# Fase 109G — Autonomous Affiliate Growth Engine

**Status:** batch, runner en statusoverzicht gebouwd, getest (10/10 nieuwe tests, 67/67 Phase 109-suites)
en **met echte eBay-data uitgevoerd**.

**Gemeten opbrengst in drie batches: 193 nieuwe ACTIVE-links en 193 nieuwe unieke koopbare onderdelen
(NL 162 / DE 31) uit 743 Browse-calls.** Dat is 3,85 calls per nieuwe kooplink.

De run gebruikte een **kopie van de archiefstore**, omdat de productiestore op `/var/data` vanuit deze
omgeving niet bereikbaar is. Dezelfde engine, dezelfde poorten en dezelfde eBay-API; alleen de store is
een kopie. De productie-opdracht in §7 schrijft naar de echte persistente store.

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

## 2. Gemeten run (echte eBay-API)

| Batch | Nieuwe links | NL / DE | Calls | Calls per link | Verzendbewijs hersteld |
|---|---:|---|---:|---:|---:|
| `p109g_live_01` | **109** | 93 / 16 | 300 | 2,75 | 0 |
| `p109g_live_02` | **74** | 61 / 13 | 272 | 3,68 | 21 |
| `p109g_live_03` | **10** | 8 / 2 | 171 | 17,10 | 20 |
| **Totaal** | **193** | 162 / 31 | **743** | **3,85** | **41** |

- Unieke koopbare onderdelen: **4.228 → 4.421** (+193); elk geaccepteerd aanbod is een nieuw onderdeel.
- Grootste bijdragers: `westfallfarm` 33, `sawparts78` 31, `clickonlinesales-cab` 12, `lohmeier-shop` 11,
  `daltonsatvs` 10, `msg-parts` 12, `newgardenstore` 14.
- GSC-modellen met nieuwe dekking: MS 880 (3), MS 181 (1), FS 90 (1).
- `getItem`: 331 calls, 1.003 hergebruikte details en 173 overgeslagen marktplaats-mismatches. De
  bewijsplanner hield 436 kandidaten op nul calls.
- De opbrengst daalt per batch (109 → 74 → 10): de sterkste verkopers komen eerst. De scheduler zakt die
  routes met de gemeten `route_yields`, en de runner stopt na drie batches zonder nieuwe link.

De volledige lijst met 193 bewezen links staat in `output/phase109g/measured/PHASE109G_MEASURED_RUN.json`.

## 3. Bewijs automatisch aanvullen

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

## 4. Autonome batchrunner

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

## 5. Live-status

`output/phase109g/live_status.json` (op Render `/var/data/phase109g/live_status.json`) met: huidige batch
en status, nieuwe eBay-links per marktplaats, nieuwe unieke koopbare onderdelen, Amazon-activaties,
beschikbaar quotum, onderzochte en resterende kandidaten, opgeloste bewijsblokkades, afstand tot 7.500 en
de stop- of hervatreden.

Uitlezen kan met `--mode status` of via **`GET /intern/affiliate-status`**. Die route gebruikt dezelfde
beheerderssleutel als het interne dashboard (`INTERNAL_DASHBOARD_KEY` / `ADMIN_AUDIT_KEY` / `ADMIN_KEY`),
faalt gesloten met 503 zonder sleutel, geeft 401 bij een foute sleutel en is nooit indexeerbaar.

## 6. Baseline en afstand

De opgegeven productiebaseline is **6.583** unieke koopbare onderdelen; de afstand tot 7.500 is **917**.
Het plan leest daarnaast **324** bewaarde NEEDS_EVIDENCE-kandidaten en **36** bewezen zoekpagina's uit
de checkpoints, zodat geen afgewerkte pagina opnieuw wordt gepland.
De reconciliatie in deze omgeving meet **3.554** op de repository-archiefstore en **4.228** op de kopie
waarmee de live-run is gestart (de kopie bevat de nieuwste gecommitte aanbiedingen). Beide zijn
omgevingsmetingen, geen daling: de reconciliatie geeft `environment_scope` en `persistent_*`-velden mee,
en de live-status op Render leest de persistente store. Na de gemeten run staat de kopie op **4.421**.

## 7. Verificatie

| Check | Resultaat |
|---|---|
| `tests/phase109g_autonomous.test.js` | **10/10** |
| Alle Phase 109-suites (109 … 109G) | **67/67** |
| Stage A `check_affiliate_consistency.mjs` | groen, 0 unauthorized ACTIVE |
| Stage B `affiliate_quality_gate.test.js` | groen |
| Planvalidatie | 222 pagina's, 62 groepen, 0/0/0/0 |
| Twee bestaande tests bijgesteld | 109E-8 en 109F-7/8 asserten nu de invariant in plaats van een oude telling, omdat main meer checkpoints en 75 Amazon-records met bevestigde levering heeft |
| `--mode reconcile` | 7.894 offers, 0 dubbele composietsleutels, piek-RSS 102 MB |
| Live-run (3 batches, echte API) | 193 nieuwe links, 743 calls, 0 fouten, piek-RSS 178 MB |

## 8. Productieopdracht

```bash
cd /opt/render/project/src && node scripts/phase109_ebay_expansion.mjs --mode reconcile
cd /opt/render/project/src && node scripts/phase109_ebay_expansion.mjs --mode build_109g_plan
cd /opt/render/project/src && node scripts/phase109_ebay_expansion.mjs --mode autonomous --phase 109g --max-batches 6 --max-calls 500 --max-sweeps 25 --max-gsc-parts 100 --max-shipping-recoveries 25 --safety-margin 500 --wait-for-quota --memory-budget-mb 512 --max-extra-rss-mb 150 --memory-limit-mb 2048 --memory-headroom-mb 256
cd /opt/render/project/src && node scripts/phase109_ebay_expansion.mjs --mode status --phase 109g
```

De batch schrijft naar de persistente store en checkpoints; `--mode status` toont daarna de gemeten
opbrengst. Zonder `--wait-for-quota` stopt de run bij de quotumgrens en hervat de volgende start vanaf
het checkpoint.

## 9. Wat niet is gemeten

- **De persistente productiestore.** De 193 links staan in de kopie van de archiefstore, niet op
  `/var/data`. Dezelfde opdracht op Render schrijft ze naar de productiestore; verifieer daarna met
  `--mode reconcile` en `--mode status`.
- **Amazon-activaties.** 75 records halen de leveringspoort, maar 109G activeert ze niet zelf; dat blijft
  bij het bestaande geautoriseerde pad.
- **De 539 NEEDS_EVIDENCE-kandidaten zijn niet opgelost.** De planner houdt ze op nul calls, maar hun
  blokkade (vooral NL-verzending en identiteit) vraagt bewijs dat de archiefstore niet heeft.
