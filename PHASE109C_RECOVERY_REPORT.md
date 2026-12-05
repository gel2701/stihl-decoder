# STIHLDecoder — Fase 109C: Render OOM & checkpointconsistentie

## 1. Status

- **Productie**: 8.535 ACTIVE eBay-aanbiedingen (laatst bevestigd).
- **Batch `phase109_batch_04_200`**: 59/200 onderdelen verwerkt, **33** geaccepteerde aanbiedingen in het checkpoint, **30** daarvan op de persistente schijf.
- **Ontbrekende onderdelen**: `11411605502`, `11414421600`, `11417906100` — precies de drie aanbiedingen die nog in het schrijfbuffer van de batch stonden toen Render de container doodde.
- **Deze fase is niet live uitgevoerd.** Geen nieuwe aanbiedingen, geen gewijzigde productieopslag. Alleen de engine, de bediening en de tests zijn aangepast.

## 2. Oorzaak (bewezen in de code)

`EbayHighYieldDiscoveryEngine.recordPromotions()` schreef geaccepteerde aanbiedingen eerst in `progress.accepted_offers` en in een **buffer van 15 aanbiedingen**. Daarna markeerde de run het onderdeel als afgerond en schreef `persist()` het checkpoint. De buffer werd pas bij 15 aanbiedingen, bij een stop of aan het einde van de run naar `/var/data/affiliate/ebay_offers.json` geschreven.

Bij een OOM tussen checkpoint en bufferflush:

1. het checkpoint claimt 33 aanbiedingen en het onderdeel als `done`;
2. de persistente store bevat er 30;
3. de drie resterende aanbiedingen bestaan alleen nog in het dode proces;
4. een herstart slaat het onderdeel over, dus de drie blijven permanent weg.

Daarnaast schreef elk checkpoint de ~23 MB evidence-registry volledig opnieuw (`JSON.stringify` van de hele map) en herschreef de store bij elke flush het volledige 24 MB-bestand. Dat gaf herhaaldelijke geheugenpieken bovenop de webserver in dezelfde 512 MiB-container.

## 3. Wat is aangepast

### 3.1 Duurzaamheid vóór het checkpoint (eis 1)

- Nieuwe `flushAcceptedOffers()` schrijft de buffer naar de persistente store en **faalt hard** als de store een aanbieding afkeurt. Een mislukte schrijfactie laat het checkpoint ongemoeid; het onderdeel blijft open en wordt bij hervatten opnieuw onderzocht.
- `durableCheckpoint()` doet altijd **eerst store, dan checkpoint**. Er is geen codepad meer dat een `done`-markering wegschrijft zonder dat de bijbehorende aanbiedingen op schijf staan.
- De store schrijft nu met `fsync` vóór de atomaire rename en ruimt een half geschreven tijdelijk bestand op bij een fout.

### 3.2 Gegroepeerde, begrensde checkpoints

- Store en checkpoint worden every 5 verwerkte onderdelen/sweeps bijgewerkt (`--checkpoint-every-parts`, standaard 5) in plaats van na elk onderdeel met een 24 MB herschrijving.
- Tussen twee groepen wordt niets gepersisteerd. Een crash heropent daardoor hooguit 4 onderdelen; er gaat **geen enkele geaccepteerde aanbieding verloren** en de store/checkpoint-relatie blijft kloppen.
- Na elke duurzame checkpoint wordt expliciet garbage collection uitgevoerd, zodat herhaalde store-herschrijvingen het RSS-gebruik niet opstuwen.

### 3.3 Automatische recovery bij herstart (eis 2 en 4)

- Bij elke start vergelijkt `recoverCheckpointAcceptedOffers()` alle checkpointaanbiedingen met de **exacte composiete sleutels** (`part_number:marketplace:item_id`) van de store.
- Ontbrekende aanbiedingen worden opnieuw geverifieerd met de bestaande `EbayHighVolumeEngine.evaluateOffer()`-controles: MPN/identiteit, Two-Gate, NL-verzending, affiliate-URL en campagne-ID. Eerst wordt het bestaande evidence-register gebruikt; alleen als dat ontbreekt volgt één `getItem` (binnen de quotumveiligheidsmarge).
- Alleen een nieuwe `ACCEPT` wordt weggeschreven. Al het andere wordt `NEEDS_EVIDENCE` met `source: CHECKPOINT_STORE_MISMATCH` en het onderdeel wordt uit `done_direct_parts` gehaald zodat een volgende run het opnieuw mag onderzoeken.
- De recovery is idempotent: alleen ontbrekende sleutels worden toegevoegd; de store merget op composiete sleutel en de herhaallijst (`pending_recovery_offers`) wordt geleegd zodra de aanbieding duurzaam is.

### 3.4 Geheugen van de hele Render-instance (eis 3)

- Nieuwe `src/affiliate/InstanceMemoryGuard.js` leest cgroup v2 (`memory.current` / `memory.max`) of cgroup v1 en combineert dat met de RSS van het batchproces.
- De batch stopt gecontroleerd bij `limiet − headroom` (standaard 512 MiB − 96 MiB), dus vóórdat de webserver zijn werkruimte verliest. Stopreden: `CONTAINER_MEMORY_HEADROOM_REACHED`; de store en het checkpoint worden eerst duurzaam bijgewerkt.
- `--memory-limit-mb` en `--memory-headroom-mb` zijn instelbaar; zonder cgroup-informatie blijft de bestaande procesbudgetgrens actief.
- De evidence-registry wordt alleen nog weggeschreven als er echt nieuwe `getItem`-details zijn en streamt nu per record naar een tijdelijk bestand met atomaire rename, in plaats van de hele 23 MB-map te stringifyen.

### 3.5 De drie ontbrekende onderdelen (eis 6)

`11411605502`, `11414421600` en `11417906100` blijven `NEEDS_EVIDENCE` tot de herverificatie slaagt. Ze worden niet op naam of aanname geactiveerd; alleen een volledige nieuwe `ACCEPT` met de bestaande bewijsketen schrijft ze als `ACTIVE` weg.

## 4. Veilige, hervatbare productieopdracht voor Batch 4 (eis 8)

Uitvoeren in de Render-shell, in deze volgorde. `--mode recover` start **geen** nieuwe zoekopdrachten: het herstelt alleen de checkpoint/store-consistentie.

```bash
cd /opt/render/project/src

# 1. Consistentie herstellen en bewijs herverdelen (mag herhaald worden)
node scripts/phase109_ebay_expansion.mjs --mode recover \
  --batch-id phase109_batch_04_200 \
  --memory-limit-mb 512 --memory-headroom-mb 96

# 2. Batch 4 hervatten vanaf het bestaande checkpoint
node scripts/phase109_ebay_expansion.mjs --mode live \
  --batch-id phase109_batch_04_200 \
  --input output/phase109/batches/phase109_batch_04_200.json \
  --memory-limit-mb 512 --memory-headroom-mb 96 \
  --max-calls 120
```

- `--mode recover` schrijft `phase109_recovery.json` in `/var/data/phase109` met `attempted`, `recovered`, `needs_evidence`, `deferred` en `reopened_parts`.
- Hetzelfde commando nogmaals uitvoeren is veilig: de tweede keer worden 0 aanbiedingen toegevoegd.
- Stap 2 is herhaalbaar. Bij een nieuwe 429 of geheugenstop blijft het exacte hervatpunt in `phase109_batch_04_200_progress.json` staan; dezelfde opdracht gaat verder zonder dubbele calls of dubbele aanbiedingen.
- Na afloop controleren:

```bash
cd /opt/render/project/src
node scripts/phase109_ebay_expansion.mjs --mode reconcile
```

`counts.persistent_ebay_active_offers`, `counts.duplicate_composite_keys` (moet 0 zijn) en `batch_attributions.phase109_batch_04_200.matched_in_persistent_store` moeten dan overeenkomen met het checkpoint.

## 5. Verificatie

- `node --test tests/phase109c_checkpoint_durability.test.js` — 5/5 groen:
  1. een onderbroken store-schrijfactie laat de vorige geldige store intact en ruimt het tijdelijke bestand op;
  2. een mislukte duurzame schrijfactie laat het checkpoint niet vooruitlopen; hervatten schrijft de aanbieding precies één keer;
  3. recovery herstelt een ontbrekende aanbieding uit het evidence-register, houdt een onbewijsbare kandidaat als `NEEDS_EVIDENCE`, heropent dat onderdeel en is bij een tweede run een no-op;
  4. de container-guard stopt vóór de limiet, ook met cgroup v1 en zonder limiet;
  5. de streaming evidence-registry blijft geldig en herlaadbaar.
- `node --test tests/phase109a_memory_and_resilience.test.js` — 5/5 groen, inclusief 58 sweeps + 200 onderdelen met **78 MiB** extra RSS (was 91 MiB op de basisversie).
- `node --test tests/phase109_ebay_expansion.test.js tests/phase109b_high_yield_seller_expansion.test.js` — 9/9 groen.

## 6. Bewust niet gedaan

- Geen nieuwe eBay-zoekopdrachten of activaties in deze fase (geen live-uitvoering).
- Geen wijziging aan Amazon-bestanden, zodat de parallelle Amazon-agent geen conflict krijgt.
- Geen automatische deploy of productiewijziging; de opdrachten hierboven moeten in de Render-shell worden uitgevoerd.
