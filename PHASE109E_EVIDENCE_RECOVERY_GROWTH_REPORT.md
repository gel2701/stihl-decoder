# STIHLDecoder — Fase 109E: Evidence Recovery Fix & Affiliate Growth

## 1. Status en uitgangspunt

De implementatie, de regressietests, het 109E-zoekplan en het blokkade-auditpad zijn klaar. **De productieronde is in deze omgeving niet uitgevoerd**: hier zijn geen eBay Browse-credentials en geen Render-productiedisk, dus er zijn geen productiecheckpoints om te classificeren en geen live calls gedaan. Alle productiecijfers hieronder zijn daarom expliciet als *na de eerste Render-ronde* gemarkeerd; er is niets verzonnen.

Productiebaseline (aangeleverd, 7 december 2026):

| Meting | Waarde |
|---|---:|
| Unieke koopbare onderdelen | **5.966** |
| ACTIVE eBay-aanbiedingen | **10.381** |
| Catalogusonderdelen zonder kooplink | **12.514** |
| Open NEEDS_EVIDENCE-kandidaten | **363** |
| Reeds gedekte bewijs-kandidaten | **446** |
| Nieuwe ACTIVE-aanbiedingen uit Fase 109D | **312** |
| Volgende mijlpaal | **7.500** unieke koopbare onderdelen |

## 2. Opdracht 1 — waarom 109D elke run opnieuw ~135–137 getItem-details kocht

De oorzaak is in de code en de checkpointstructuur vastgesteld; het is één deterministisch lek met drie versterkers.

### 2.1 Hoofdoorzaak: een mislukte `getItem` werd nergens vastgelegd

`recoverNeedsEvidenceCandidates()` deed dit:

```js
if (res.success && res.item) {
  detail = { ...res.item, ... };
  this.evidenceRegistry.record(candidate.item_id, detail);
  summary.detail_fetched += 1;
} else {
  summary.detail_unavailable += 1;   // ← alleen een teller
}
```

Een listing die 404 geeft, "no item" teruggeeft of niet parsebaar is, kwam **niet** in de registry. De kandidaat bleef met status `NEEDS_EVIDENCE` in het checkpoint, en de regel

```js
if (previous && previous.status !== 'NEEDS_EVIDENCE') continue;
```

slaat een kandidaat alleen over als hij *opgelost* is. Onopgeloste kandidaten worden dus elke run opnieuw doorlopen. Voor de ~136 kandidaten zonder bruikbaar detail betekende dat: elke run opnieuw 136 × `getItem` → 404 → niets bewaard → volgende run weer 136 calls. Dat verklaart de stabiele 135–137 calls per run zonder één nieuwe activatie. De registry zelf (TTL, `fetched_at`, normalisatie in `parseItemDetail`) was niet de oorzaak: een *geslaagd* detail werd wél hergebruikt.

### 2.2 Versterker: alternatieve zoekopdrachten hadden geen geheugen

De alternatieve-zoekronde (`EVIDENCE_ALTERNATIVE_LISTING`, NL + DE) werd per kandidaat uitgevoerd zonder dat de uitgevoerde zoekopdracht in de resolutie werd vastgelegd. Elke run opnieuw: 8 zoekopdrachten, elk tot 20 summaries, en per summary met een gedeeld MPN mogelijk nóg een `getItem` (`evaluateSummaryForMatches`). Zonder nieuwe listing leverde dat nul activaties op, maar wel elke run dezelfde calls.

### 2.3 Versterker: marketplace-identiteit werd als ruwe string vergeleken

```js
if (detail && detail.marketplace && detail.marketplace !== marketplace) detail = null;
```

Oudere checkpoints en registry-records kunnen `NL`/`DE` of een andere spelling bevatten. Zo'n verschil maakte een vers, geldig detail ongeldig en dwong een refetch — zonder dat dit als oorzaak zichtbaar was.

### 2.4 Versterker: negatief bewijs werd niet weggeschreven

`persist()` spoelde de registry alleen weg als `stats.recorded` veranderde. Een nieuw soort record (mislukking) moest dus een eigen wijzigingssignaal krijgen, anders zou het alsnog elke run verdwijnen.

### 2.5 Wat is hersteld

| Onderdeel | Wijziging |
|---|---|
| `EbayEvidenceRegistry` | Negatief bewijs (`available:false`) met `reason`, `retry_after_at` en `negative_hits`; `recordUnavailable()`, `isUnavailable()`, `entry()`; `stats.changes` als opslagsignaal; schema 1.1.0 (bestaande 1.0.0-bestanden laden ongewijzigd) |
| `classifyGetItemFailure()` | Terminale fouten (404/410/"no item"/onparseerbaar) → 7 dagen; 429 → 15 minuten; 5xx/netwerk → 6 uur; auth/config → 1 uur |
| `recoverNeedsEvidenceCandidates()` | Hergebruikt negatief bewijs (0 calls), registreert elke mislukking, normaliseert marketplace, en slaat een alternatieve zoekopdracht over als die binnen 7 dagen al voor deze kandidaat liep |
| Grounded retry | Een zoekopdracht wordt **wel** opnieuw gedaan als de kandidaat in deze run een nieuw detail kreeg of als het venster (7 dagen) is verlopen — geen permanente uitsluiting |
| `evaluateSummaryForMatches()` | Raadpleegt dezelfde negatieve cache vóór een `getItem`, zodat een dode listing ook via een sweep niet opnieuw wordt gekocht |
| Rapportage | `detail_unavailable_cached`, `get_item_failures`, `marketplace_mismatch_refetch`, `alternative_searches_skipped`, `browse_calls_saved` per run |

De veiligheidsmarge, het callbudget, de Two-Gate, MPN/GTIN-controles, NL-verzendbewijs, affiliatevoorwaarden, caps en kill-switches zijn niet aangeraakt. Een mislukte `getItem` levert nog steeds géén bewijs en activeert dus niets.

### 2.6 Bewijs dat het lek dicht is

`tests/phase109e_evidence_recovery.test.js`:

- test 1: twee opeenvolgende runs op dezelfde batch → **1** `getItem` in totaal, tweede run 0 `getItem`, 0 alternatieve zoekopdrachten, `browse_calls_saved ≥ 2`, negatief record staat op schijf;
- test 5: na het verlopen van het zoekvenster worden de alternatieve zoekopdrachten wél opnieuw gedaan (geen lock-out);
- test 3: elke foutklasse krijgt het juiste retryvenster;
- test 4: `NL` en `EBAY_NL` zijn dezelfde marktplaats (geen refetch), bewijs uit de andere marktplaats geeft één gegronde refetch.

### 2.7 Aanvulling 109E.1 — correcties vóór merge

Drie punten uit de review zijn aangepast binnen dezelfde PR:

| Punt | Wijziging | Bewijs |
|---|---|---|
| GSC-voortgang over runs | De GSC-selectie gebeurt nu **binnen `run()`**, ná het laden van `phase109e_live`. Alle `done_direct_parts` en alle onderdelen met een ACTIVE-kooplink worden vóór de truncatie uitgesloten. Elke run pakt automatisch de volgende 100; geen reset, geen dubbele call. | Test 9: 250 kandidaten → 100 / 100 / 50, disjunct, 500 calls totaal (250 × 2 marktplaatsen) |
| GSC werkelijk uitvoerbaar | De GSC-stage is **Stage 0** en draait vóór de sweeps. Een volle sweep-backlog kan het GSC-budget dus niet meer opeten. De gezamenlijke `--max-calls`, de 500-calls veiligheidsmarge en alle verificatiepoorten blijven gelden. | Test 10: 25 open sweeps, budget 20 calls, 10 GSC-onderdelen → 20 directe calls, 0 sweeps, 10 onderdelen verwerkt |
| Render-opdracht | `--memory-budget-mb 512 --max-extra-rss-mb 150 --memory-limit-mb 2048 --memory-headroom-mb 256` toegevoegd (109D-bewezen combinatie), ongewijzigd 500 calls en 500 marge. | Commando in §6 en in `PHASE109E_EXPANSION.json` |

De negative-evidence-cache, Two-Gate, MPN/GTIN-controles, NL-verzendbewijs en alle bestaande ACTIVE-links zijn ongewijzigd. `complete=true` wordt niet meer gemeld zolang er nog GSC-onderdelen voor een volgende run openstaan.

## 3. Opdracht 2 — de 363 blokkades inzichtelijk

### 3.1 Methode

`src/affiliate/EbayEvidenceBlockerClassifier.js` reduceert elke open kandidaat tot de **eerste** blokkade, in de volgorde waarin de bestaande engine hem evalueert:

1. geen listingreferentie (`item_id` ontbreekt) → `LISTING_REFERENCE_MISSING`;
2. bewezen dode listing (`ITEM_NOT_FOUND`/`ITEM_UNPARSEABLE`) → `LISTING_UNAVAILABLE`;
3. `first_blocking_step` uit het bestaande verdict;
4. anders de eerste bekende `reason_code` (MPN-mismatch, tegenstrijdig bewijs, identiteit, bundel, voorraad, affiliatelink, verzending);
5. anders `UNCLASSIFIED`.

Er wordt niets versoepeld en niets verzonnen: de classificatie leest alleen wat het bestaande Two-Gate-verdict al vastlegde. Per blokkadetype rapporteert het auditbestand:

- aantal kandidaten en aantal met GSC-prioriteit;
- GSC-prioriteitsmodellen met aantallen;
- marktplaatsverdeling;
- of het automatisch oplosbaar is en via welke bron (`resolvable_by`);
- voorbeeldonderdeelnummers en item-id's.

### 3.2 Draaien op productie

```bash
cd /opt/render/project/src && node scripts/phase109_ebay_expansion.mjs --mode audit_evidence --phase 109e
```

Schrijft `/var/data/phase109e/NEEDS_EVIDENCE_BLOCKERS.json` en `NEEDS_EVIDENCE_BLOCKERS.md`. **0 Browse-calls**, geen `getItem`, geen gate. Zonder checkpoints stopt de mode met `NO_CHECKPOINTS_FOUND` in plaats van aantallen te verzinnen — dat is lokaal geverifieerd.

De uitkomst vult onderstaande tabel (nu nog leeg, want de productiecheckpoints staan niet in deze omgeving):

| Blokkade | Kandidaten | GSC-prioriteit | Automatisch oplosbaar | Bron |
|---|---:|---:|---|---|
| *na de audit op Render in te vullen uit `NEEDS_EVIDENCE_BLOCKERS.md`* | | | | |

Automatisch oplosbare blokkades worden door de bestaande recovery-route aangepakt zodra er bewijs is (nieuw `getItem`-detail, nieuwe NL-verzending, of een alternatieve listing). Niet-oplosbare blokkades (tegenstrijdig bewijs, geen listingreferentie) blijven `NEEDS_EVIDENCE`; alleen aantoonbaar onjuiste matches worden `REJECTED`.

## 4. Opdracht 3 — de 109E-uitbreiding

### 4.1 Prioriteit 1: nog niet onderzochte GSC-prioriteitsmodellen

`buildPhase109EDirectParts()` selecteert uit de compacte index alle zero-link-onderdelen met een GSC-prioriteitsmodel die nog niet direct zijn onderzocht en niet in de 142-bewijsblokkade zitten. In de gecommitte index:

| Meting | Waarde |
|---|---:|
| GSC-prioriteitsonderdelen in de index | 1.419 |
| Daarvan nog niet direct onderzocht (doelgroep 109E) | **921** |
| Geselecteerd in het plan | **921** |

De live run gebruikt `--max-gsc-parts` (standaard 100 per ronde). De selectie leest het persistente checkpoint: onderdelen die daar al in `done_direct_parts` staan of inmiddels een ACTIVE-kooplink hebben, worden vóór de truncatie uitgesloten. Opeenvolgende runs gaan daardoor aantoonbaar verder (100 → 100 → 50 bij 250 kandidaten) zonder reset en zonder hetzelfde onderdeel twee keer te zoeken.

### 4.2 Prioriteit 2: nieuwe bewezen verkopers en aanvullende catalogusbereiken

`PHASE109E_SELLER_ROUTES` bevat **23 verkopers per marktplaats** (NL én DE):

- de 13 bewezen 109D-verkopers, verdiept tot offset 2.000 (topvier) of 1.600 (acht) en 1.200 (`saegenspezi_de`, lagere prioriteit);
- 10 verkopers die in 109B aantoonbaar opbrengst hadden maar door 109D niet verdiept zijn: `hatch4045`, `sawpartsbybechtold`, `customchainsawparts`, `soluzi56`, `dandrikop`, `csservicecenter`, `dms62`, `sawzillaparts`, `quality_parts_10906`, `hsparts1` (tot offset 1.000);
- 28 bewezen OEM-prefixzoeksopdrachten krijgen in beide marktplaatsen een extra resultaatblok.

Het plan is coverage-aware: een pagina die een checkpoint aantoont wordt nooit opnieuw onderzocht. `ERROR` of een pagina zonder gerapporteerd aantal bewijst niets en blijft gepland.

| Meting | Waarde |
|---|---:|
| Pagina's in het plan (schone host) | **432** |
| Waarvan `EBAY_NL` / `EBAY_DE` | 216 / 216 |
| Verkopersgroepen (23 × 2) | 46 |
| OEM-prefixgroepen (28 × 2) | 56 |
| Validatie (ongeldig / hiaten / overlap / duplicaten) | 0 / 0 / 0 / 0 |

In productie plant de live run alleen de pagina's die de echte checkpoints nog niet dekken; de 432 is de maximale dekking van een schone host.

### 4.3 Prioriteit 3 en 4: eBay.nl/DE en Amazon

- Elke pagina en elke directe zoekopdracht loopt in **beide** marktplaatsen.
- Amazon: 109E hergebruikt het bestaande, geautoriseerde pad. Een bestaande `ACTIVE` Amazon-aanbieding voor een NEEDS_EVIDENCE-onderdeel wordt als `COVERED_BY_AMAZON` opgelost en telt mee in de dekking. Er worden **geen nieuwe Amazon-kooplinks geclaimd** zonder het bestaande verificatiebewijs (Two-Gate/ASIN-identiteit); de Amazon-productcontrole vereist een eigen gecredentialeerde ronde en is hier niet uitgevoerd. Dat staat expliciet in de rapportage, zodat een Amazon-link nooit als "nieuw" verschijnt zonder bewijs.

## 5. Opdracht 4 — meten

De run rapporteert deze velden afzonderlijk (bron tussen haakjes):

| Rapportveld | Bron |
|---|---|
| Nieuwe ACTIVE eBay-links | `run_metrics.new_active_offers`, `new_first_buy_links` |
| Nieuwe ACTIVE Amazon-links | `combined_buyable_amazon_parts` delta; 109E claimt geen nieuwe zonder bewijs |
| Nieuwe unieke koopbare onderdelen | `metrics.combined_buyable_after_run`, `store.active_after - active_before` |
| Bewijs automatisch aangevuld | `evidence_recovery.detail_fetched` + `evidence_reused` |
| NEEDS_EVIDENCE werkelijk opgelost | `evidence_recovery.activated`, `covered_by_amazon`, `covered_by_existing_active` |
| Browse-calls per nieuwe kooplink | `run_metrics.api_calls_per_first_link` |
| Bespaarde herhaalde getItem-calls | `evidence_recovery.detail_unavailable_cached` + `alternative_searches_skipped` + `browse_calls_saved` |
| Nieuwe dekking per GSC-prioriteitsmodel | `run_metrics.gsc_priority_models_with_new_coverage` |
| Persistente/publieke koopdekking | `metrics.combined_buyable_after_run` + `--mode reconcile` |

Na de run:

```bash
node -e "const fs=require('fs');const r=JSON.parse(fs.readFileSync('/var/data/phase109e/batches/phase109e_live_result.json','utf8'));console.log(JSON.stringify({complete:r.complete,stopped:r.stopped,run_metrics:r.run_metrics,evidence_recovery:r.evidence_recovery,combined_buyable_after_run:r.metrics.combined_buyable_after_run,combined_source:r.metrics.combined_buyable_source,needs_evidence_remaining:r.metrics.needs_evidence_remaining},null,2))"
```

## 6. Exacte Render Shell-opdrachten

Controleer eerst dat er geen batch draait:

```bash
ps aux | grep '[p]hase109_ebay_expansion' || echo "geen actieve batch"
```

Classificeer daarna de 363 kandidaten (0 Browse-calls):

```bash
cd /opt/render/project/src && node scripts/phase109_ebay_expansion.mjs --mode audit_evidence --phase 109e
```

Start de eerste gecontroleerde 109E-productieronde (max 25 sweeps, 500 calls, 100 GSC-directe onderdelen, 500 calls marge, 2.048 MiB met 256 MiB headroom):

```bash
cd /opt/render/project/src && node scripts/phase109_ebay_expansion.mjs --mode live --phase 109e --max-sweeps 25 --max-calls 500 --max-gsc-parts 100 --safety-margin 500 --memory-budget-mb 512 --max-extra-rss-mb 150 --memory-limit-mb 2048 --memory-headroom-mb 256
```

Hervatten mag met exact dezelfde opdracht (afzonderlijk checkpoint `/var/data/phase109e/batches/phase109e_live_progress.json`, batch-id `phase109e_live`). Daarna de definitieve meting:

```bash
cd /opt/render/project/src && node scripts/phase109_ebay_expansion.mjs --mode reconcile
```

Het zoekplan kan los worden geregenereerd met:

```bash
cd /opt/render/project/src && node scripts/phase109_ebay_expansion.mjs --mode build_109e_plan
```

## 7. Verificatie in deze omgeving

| Controle | Resultaat |
|---|---|
| Nieuwe suite `tests/phase109e_evidence_recovery.test.js` | **10/10 groen** |
| Alle Phase 109-suites samen (109, 109A, 109B, 109B.1, 109C, 109D, 109E) | **49/49 groen** |
| Stage A `node scripts/check_affiliate_consistency.mjs` | 0 overtredingen, 0 GTIN-fouten, 0 ACTIVE-lekken |
| Stage B `node tests/affiliate_quality_gate.test.js` | **7/7 groen** |
| `git diff --check` | schoon |
| `--mode build_109e_plan` | 432 pagina's, validatie 0/0/0/0 |
| `--mode audit_evidence` zonder checkpoints | `NO_CHECKPOINTS_FOUND`, 0 calls, geen verzonnen aantallen |

## 8. Beperkingen

- De productieronde is niet uitgevoerd: de baseline blijft 5.966 koopbare onderdelen tot de eerste Render-run, en de blokkadetabel wordt pas daarna gevuld.
- De 363 kandidaten zijn hier niet individueel geclassificeerd omdat de productiecheckpoints (`/var/data`) niet in deze omgeving staan. De mode doet dat op Render in één keer, op de echte data.
- Nieuwe Amazon-kooplinks zijn niet toegevoegd: daarvoor is het bestaande geautoriseerde Amazon-verificatiepad met eigen credentials nodig. 109E telt bestaande Amazon-dekking en lost gedekte kandidaten op, maar claimt geen onbewezen ASIN's.
- De volledige productiesuite draait in CI; lokaal ontbreken sommige niet-109-suites door de native `better-sqlite3`-module.
