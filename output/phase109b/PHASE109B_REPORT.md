# STIHLDecoder — Fase 109B: High-Yield Seller Expansion

## 1. Doel & Uitgangspunt

- **Doel**: Naar minimaal **4.000** unieke koopbare STIHL-onderdelen (hergebruik van Fase 109: **191** eerste kooplinks uit **415** Browse-calls; de **58** oorspronkelijke sweeps worden **niet** herhaald).
- **Actuele database-monitor (lokaal archief vs Render productie)**:
  - Lokaal archief baseline: **3554** unieke koopbare onderdelen (**446** onder 4.000).
  - Reconciliatie leest voortaan zowel `/var/data/phase109/batches/` als `/var/data/phase109b/batches/` en koppelt aanbiedingen strikt via exacte composiete sleutel (`part_number:marketplace:item_id`).

## 2. Fase 109B Paginering, Verkopers & OEM-sweeps

- **Totaal geplande 109B-sweeps**: **143** (`limit=200`, `filter=deliveryCountry:NL`, **0** overlap met de oorspronkelijke 58 sweeps)
  - Gepagineerde verkopersroutes (`offset >= 50` voor eerder gesweepte routes, `offset >= 0` voor nieuwe verkopers): **87**
  - Gerichte OEM-onderdeelprefixen (`offset >= 50` vervolg + nieuwe open 4-cijferige prefixen): **56**
- **Hoogst geprioriteerde verkopers**: `daltonsatvs`, `die-moped-metzger`, `qualitytools4sale`, `msg-parts`, gevolgd door `newgardenstore`, `robzgarage`, `hatch4045`, `sawpartsbybechtold` en nieuwe bewezen verkopers (`kettenfaenger`, `csservicecenter`, `dms62`, `suncoastcyclesports`, `eqsalesmiami`, `hsparts1` e.a.).

## 3. Oplossingen voor Rapportage & Veiligheid

- `/var/data/phase109/batches/` en `/var/data/phase109b/batches/` standaard opgenomen in `EbayProductionReconciler`.
- Scheiding tussen cumulatieve batchcijfers (`cumulative_metrics`) en aanwinst van de actuele uitvoering (`run_metrics`, inclusief `first_buy_links_per_100_calls`).
- `CALL_BUDGET_REACHED` als uitsluitend `--max-calls` is bereikt; `QUOTA_SAFETY_MARGIN_REACHED` uitsluitend voor de 500-calls API-reserve.
- Categorie-indeling verrijkt uit bestaande `parts_catalog.json` en `parts_section_enrichment.json` via `classifyPartCategory` zonder onbewezen classificaties te verzinnen.

## 4. Directe Resumable Wachtrijen (5 × 200 onderdelen)

| Batch | Onderdelen | GSC-prioriteit | Reparatie/Slijtage | GHS-bewijs |
|---|---:|---:|---:|---:|
| `phase109b_batch_01_200` | 200 | 200 | 200 | 105 |
| `phase109b_batch_02_200` | 200 | 200 | 64 | 81 |
| `phase109b_batch_03_200` | 200 | 200 | 0 | 100 |
| `phase109b_batch_04_200` | 200 | 200 | 0 | 0 |
| `phase109b_batch_05_200` | 200 | 121 | 79 | 79 |
