# STIHLDecoder — Fase 109: eBay High-Volume First Buy Expansion

## 1. Administratieve afronding Fase 108

- **Batch A (`queue_50_render`)**: **40** afgehandeld, **0** nieuwe `ACTIVE`, **9** kandidaten `NEEDS_EVIDENCE`.
- **Batch B (`ebay_ne_146_render`)**: **146** afgehandeld, **3** geaccepteerde `eBay.nl`-aanbiedingen, **142** `NEEDS_EVIDENCE`, **1** reeds `ACTIVE`, **0** resterend, geen rate-limitblokkade.

## 2. Reconciliatie & Geheugenzuinige Architectuur (Fase 109A)

- **Compacte pre-built index**: `output/phase109/compact_discovery_index.json` (`14926` open onderdelen, zonder runtime SQLite of fitment-shards).
- **Streaming eBay store I/O**: `streamEbayOfferRecords`, `loadEbayStoreSummary` en `saveEbayOfferStoreStreaming` verwerken de ~24 MB store met lage RSS-voetafdruk.
- **Gescheiden uitvoering**: `reconcile`, `live` en `verify_public` zijn volledig ontkoppeld.

## 3. High-Yield Ontdekkingswachtrij & Inverted MPN Index

- **Geïndexeerde open catalogusonderdelen**: **14926**
- **Nooit eerder op eBay doorzochte zero-linkkandidaten**: **14129**
- **Multi-resultaat sweeps**: **58** queries (`limit=50`, `filter=deliveryCountry:NL`)
- **Veiligheidsmarge eBay API**: **500** Browse-calls gereserveerd.

| Batch | Onderdelen | GSC-prioriteit | Reparatie/Slijtage | GHS-bewijs |
|---|---:|---:|---:|---:|
| `phase109_batch_01_200` | 200 | 200 | 200 | 105 |
| `phase109_batch_02_200` | 200 | 200 | 64 | 81 |
| `phase109_batch_03_200` | 200 | 200 | 0 | 100 |
| `phase109_batch_04_200` | 200 | 200 | 0 | 0 |
| `phase109_batch_05_200` | 200 | 121 | 79 | 79 |

## 4. Live eBay Browse API Status

- **Status**: `NOT_EXECUTED` (lokaal zijn geen eBay Browse API-credentials geconfigureerd; uitvoering op Render gebruikt de gescheiden geheugenzuinige modi `--mode reconcile`, `--mode live` en `--mode verify_public`).
