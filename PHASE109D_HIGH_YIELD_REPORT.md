# STIHLDecoder — Fase 109D: High-Yield Seller Expansion & Evidence Recovery

## 1. Status en uitgangspunt

De implementatie, de tests en het zoekplan zijn klaar. **De productieronde is in deze omgeving niet uitgevoerd**: hier zijn geen eBay Browse-credentials en geen Render-productiedisk beschikbaar. Alle productiecijfers hieronder zijn daarom expliciet gemarkeerd als *na de eerste Render-ronde in te vullen*; er zijn geen aantallen verzonnen.

Productiebaseline (7 december 2026, aangeleverd):

| Meting | Waarde |
|---|---:|
| Unieke koopbare onderdelen | **5.654** |
| ACTIVE eBay-aanbiedingen | **10.069** |
| Onderdelen zonder directe kooplink | **12.826** |
| Nieuwe ACTIVE-aanbiedingen uit Fase 109B | **1.356** |
| NEEDS_EVIDENCE-kandidaten | **350** |
| Fase 109B | `complete=true`, `sweeps_pending=0` |
| Volgende mijlpaal | **7.500** unieke koopbare onderdelen |

Succescriterium blijft: aantoonbaar meer **unieke onderdelen met een directe koopmogelijkheid**, niet alleen meer onderzochte listings.

## 2. Wat is geïmplementeerd

| Bestand | Wijziging |
|---|---|
| `src/affiliate/EbayHighYieldDiscoveryEngine.js` | `PHASE109D_SELLER_ROUTES`, `buildPhase109DSweepTasks()`, automatisch bewijsherstel voor NEEDS_EVIDENCE, persistente `combined_buyable_after_run`, GSC-modeldekking per nieuwe kooplink |
| `scripts/phase109_ebay_expansion.mjs` | `--mode build_109d_plan`, `--phase 109d`, inlezen van bewaard NEEDS_EVIDENCE-bewijs uit eerdere checkpoints, `--max-evidence-searches` |
| `src/affiliate/EbayProductionReconciler.js` | leest ook `/var/data/phase109d/batches` en `output/phase109d/batches` |
| `output/phase109d/sweep_plan_109d.json` | nieuwe, gevalideerde zoekplan (136 pagina's) |
| `output/phase109d/PHASE109D_EXPANSION.json` | compacte planningssamenvatting + Render-opdrachten |
| `tests/phase109d_high_yield_expansion.test.js` | 5 regressietests voor plan, bewijsherstel, hervatten en rapportage |

Er is geen parallel aanbodregister en geen nieuwe verificatie-engine gebouwd. Alle beslissingen lopen via de bestaande `EbayHighVolumeEngine.evaluateOffer`, Two-Gate, `HistoricalMismatches`, GTIN-validatie, marketplace-caps en verzendbewijs.

## 3. Zoekplan: verdieping van bewezen verkopers

`buildPhase109DSweepTasks({ priorDoneSweeps })` leest de **werkelijke checkpoints** en plant alleen ontbrekende resultaatbereiken. Een `DONE`-pagina dekt `[offset, offset + min(raw_count, limit))`. `null`/ontbrekende aantallen bewijzen niets, `ERROR` geldt niet als voltooid en een uitgeputte catalogus levert geen vervolgpagina op. Elke pagina voldoet aan `offset === 0 || offset % limit === 0`; de planner kiest de paginagrootte, nooit een handmatige offsetlijst.

Het plan dekt **13 verkopers in zowel `EBAY_NL` als `EBAY_DE`**: 26 routes, **136 pagina's** (68 NL, 68 DE), 0 ongeldig, 0 hiaten, 0 overlap, 0 duplicaten.

| Verkoper | NL-pagina's | DE-pagina's | Verklaarde bovengrens |
|---|---:|---:|---:|
| `daltonsatvs` | 6 | 6 | 1.200 |
| `die-moped-metzger` | 6 | 6 | 1.200 |
| `kettenfaenger` | 6 | 6 | 1.200 |
| `newgardenstore` | 6 | 6 | 1.200 |
| `msg-parts` | 5 | 5 | 1.000 |
| `adjusterc152-4` | 5 | 5 | 1.000 |
| `robzgarage` | 5 | 5 | 1.000 |
| `shoresmallenginepartsandaccessories` | 5 | 5 | 1.000 |
| `suncoastcyclesports` | 5 | 5 | 1.000 |
| `eqsalesmiami` | 5 | 5 | 1.000 |
| `grocer_3749` | 5 | 5 | 1.000 |
| `qualitytools4sale` | 5 | 5 | 1.000 |
| `saegenspezi_de` | 4 | 4 | 800 |

`saegenspezi_de` blijft kandidaat, maar staat met lagere prioriteit onder de verkopers met aantoonbaar hogere opbrengst.

De getoonde pagina's zijn de **maximale** dekking van een schone 109D-run. In productie worden pagina's die een checkpoint al bewijst overgeslagen en gaat het plan verder waar de dekking eindigt. Bij een bewezen `[0,600)`-bereik plant de engine bijvoorbeeld exact `600`, `800` en `1000`; dat is als regressietest vastgelegd.

## 4. Automatisch bewijs aanvullen (350 kandidaten)

`recoverNeedsEvidenceCandidates()` werkt de bewaarde NEEDS_EVIDENCE-pool in deze vaste volgorde af:

1. **Hergebruik bestaand bewijs** uit `EbayEvidenceRegistry` en de persistente NL-verzendbevestiging. Dit kost **geen** Browse-call.
2. **Ontbrekende product-/MPN-informatie** ophalen met de bestaande `getItem`-call (`fieldgroups=PRODUCT`) — alleen als er nog geen opgeslagen detail is.
3. **Alternatieve eBay-aanbiedingen** van het exacte canonieke onderdeelnummer zoeken op `EBAY_NL` en `EBAY_DE`, binnen de resterende sweep-budgetruimte.
4. **Amazon**: een bestaande `ACTIVE` Amazon-aanbieding voor het onderdeel wordt als reeds koopbaar geregistreerd (`COVERED_BY_AMAZON`). Er wordt geen Amazon-kooplink verzonnen en er is in deze fase geen nieuwe Amazon-crawl of Amazon-API-integratie toegevoegd.

Per kandidaat wordt een persistente resolutie opgeslagen:

| Resolutie | Betekenis |
|---|---|
| `ACTIVE` | Alle bestaande poorten passeerden; de aanbieding is duurzaam weggeschreven |
| `NEEDS_EVIDENCE` | Bewijs ontbreekt nog; de kandidaat blijft bewaard |
| `REJECTED` | Aantoonbaar onjuiste of tegenstrijdige match |
| `COVERED_BY_AMAZON` | Onderdeel is al koopbaar via een bestaande Amazon-ACTIVE-aanbieding |
| `COVERED_BY_EXISTING_ACTIVE` | Onderdeel heeft al een ACTIVE eBay-aanbieding |

Een bestaande correcte ACTIVE-aanbieding wordt nooit verwijderd. Een kandidaat zonder bewijs wordt nooit geactiveerd. Een hervatte run slaat eerder opgeloste kandidaten over.

## 5. Herstel van de rapportagefout

`combined_buyable_after_run` kwam uit `meta.index.combinedParts.size`. Die set wordt bij de start van de run opgebouwd en kan verouderd zijn; daardoor rapporteerde de laatste run 5.538 terwijl de reconciliatie 5.654 bevestigde.

Sinds Fase 109D leest `measurePersistentCombinedBuyable()` de **persistente eBay-store opnieuw** en verenigt die met de Amazon-ACTIVE-onderdelen uit de runindex (of compacte index). De rapportagevelden zijn nu:

- `combined_buyable_after_run`
- `combined_buyable_amazon_parts`
- `combined_buyable_ebay_parts`
- `combined_buyable_source: "PERSISTENT_AMAZON_UNION_EBAY_STORE"`

De reconciliatie (`--mode reconcile`) blijft de definitieve productiemeting. De regressietest bewijst dat een verouderde `index.combinedParts.size` de rapportage niet meer kan bepalen.

## 6. Uitvoering, checkpoint en bescherming

- Afzonderlijk, hervatbaar checkpoint: **`/var/data/phase109d/batches/phase109d_live_progress.json`** (resultaat: `phase109d_live_result.json`).
- Productiegegevens blijven onder `/var/data`; de reconciliatie leest de nieuwe map mee.
- Minimaal **500** Browse-calls veiligheidsmarge.
- Maximaal **25 sweeps** en **500 calls** per ronde. Alternatieve bewijszoekopdrachten delen dat sweepbudget; de engine reserveert een begrensd deel (`--max-evidence-searches`, standaard 8) zodat de verkoopverdieping het bewijsherstel niet volledig verdringt.
- Maximaal **2.048 MiB** instance-geheugen en **256 MiB** headroom.
- Geen `--reset`; geen bestaande ACTIVE-records verwijderen.
- Een 429 stopt veilig en de run is hervatbaar.

## 7. Exacte Render Shell-opdracht (eerste productieronde)

Controleer eerst dat er geen batch draait:

```bash
ps aux | grep '[p]hase109_ebay_expansion' || echo "geen actieve batch"
```

Start daarna de eerste 109D-ronde:

```bash
cd /opt/render/project/src && node scripts/phase109_ebay_expansion.mjs --mode live --phase 109d --max-sweeps 25 --max-calls 500 --safety-margin 500 --memory-limit-mb 2048 --memory-headroom-mb 256
```

Na een geslaagde of gedeeltelijk afgebroken ronde (hervatten mag met dezelfde opdracht):

```bash
cd /opt/render/project/src && node scripts/phase109_ebay_expansion.mjs --mode reconcile
```

Het zoekplan wordt bij iedere live run opnieuw uit de echte checkpoints opgebouwd; het gecommitte `output/phase109d/sweep_plan_109d.json` is het geauditeerde artefact en kan ook los worden geregenereerd met:

```bash
cd /opt/render/project/src && node scripts/phase109_ebay_expansion.mjs --mode build_109d_plan
```

## 8. Productierapport na de eerste ronde

Lees de cijfers uit het resultaatbestand:

```bash
node -e "const fs=require('fs');const r=JSON.parse(fs.readFileSync('/var/data/phase109d/batches/phase109d_live_result.json','utf8'));console.log(JSON.stringify({batch_id:r.batch_id,complete:r.complete,stopped:r.stopped,store:r.store,run_metrics:{new_active_offers:r.run_metrics.new_active_offers,new_first_buy_links:r.run_metrics.new_first_buy_links,new_active_ebay_nl:r.run_metrics.new_active_ebay_nl,new_active_ebay_de:r.run_metrics.new_active_ebay_de,total_browse_calls:r.run_metrics.total_browse_calls,activations_by_seller:r.run_metrics.activations_by_seller,gsc_priority_models_with_new_coverage:r.run_metrics.gsc_priority_models_with_new_coverage},evidence_recovery:r.evidence_recovery,combined_buyable_after_run:r.metrics.combined_buyable_after_run,combined_source:r.metrics.combined_buyable_source,needs_evidence_remaining:r.metrics.needs_evidence_remaining},null,2))"
```

Daarna vullen de volgende velden het rapport:

| Rapportveld | Bron |
|---|---|
| Nieuwe ACTIVE-affiliatelinks | `run_metrics.new_active_offers` / `new_first_buy_links` |
| Nieuwe unieke koopbare onderdelen | `store.active_after - store.active_before` en `combined_buyable_after_run` |
| Activaties per verkoper en marketplace | `run_metrics.activations_by_seller`, `new_active_ebay_nl`, `new_active_ebay_de` |
| Automatisch aangevuld bewijs | `evidence_recovery.activated` + `activated_keys` |
| Resterende NEEDS_EVIDENCE | `metrics.needs_evidence_remaining` |
| Verbruikte Browse API-calls | `run_metrics.total_browse_calls` (per ronde), `cumulative_metrics.total_browse_calls` (cumulatief) |
| Werkelijke persistente totaalcijfers | `metrics.combined_buyable_after_run` + `--mode reconcile` |
| GSC-prioriteitsmodellen met extra koopdekking | `run_metrics.gsc_priority_models_with_new_coverage` |

## 9. Verificatie

- Nieuwe suite: `node --test tests/phase109d_high_yield_expansion.test.js` → **5/5 groen**.
- Alle Phase 109-suites samen: `node --test tests/phase109_ebay_expansion.test.js tests/phase109a_memory_and_resilience.test.js tests/phase109b_high_yield_seller_expansion.test.js tests/phase109b1_pagination_recovery.test.js tests/phase109c_checkpoint_durability.test.js tests/phase109d_high_yield_expansion.test.js` → **39/39 groen**.
- Stage A `node scripts/check_affiliate_consistency.mjs` → 0 overtredingen, 0 GTIN-fouten, 0 ACTIVE-lekken.
- Stage B `node tests/affiliate_quality_gate.test.js` → **7/7 groen**.
- `git diff --check` → schoon.

## 10. Beperkingen

- De productieronde is niet uitgevoerd; de baseline blijft 5.654 koopbare onderdelen tot de eerste Render-run.
- Amazon-verrijking beperkt zich tot de bestaande ACTIVE-registratie. Zonder Amazon-productAPI of geautoriseerde marketplace-toegang worden geen nieuwe Amazon-kooplinks geclaimd.
- De volledige productiesuite draait in CI; lokaal ontbreekt de native `better-sqlite3`-module voor enkele niet-109-suites.
