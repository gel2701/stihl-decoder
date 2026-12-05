# STIHLDecoder — Fase 109: eBay High-Volume First Buy Expansion

## 1. Administratieve afronding Fase 108

- **Batch A (`queue_50_render`)**: **40** afgehandeld, **0** nieuwe `ACTIVE`, **9** kandidaten `NEEDS_EVIDENCE`.
- **Batch B (`ebay_ne_146_render`)**: **146** afgehandeld, **3** geaccepteerde `eBay.nl`-aanbiedingen, **142** `NEEDS_EVIDENCE`, **1** reeds `ACTIVE`, **0** resterend, geen rate-limitblokkade.
- Alle **142** `NEEDS_EVIDENCE`-onderdelen blijven bewaard en worden alleen heronderzocht bij nieuw onafhankelijk bewijs of een alternatieve listing.

## 2. Reconciliatie (Git-archief vs. Render `/var/data`)

- **Lokaal git-archief (`65bdf3dc`)**: **7.894** `ACTIVE` eBay-aanbiedingen (`5.619` NL / `2.275` DE), **3.554** unieke koopbare onderdelen (`Amazon ∪ eBay`).
- **Render Shell-meting**: **7.973** `ACTIVE` eBay-aanbiedingen (`5.662` NL / `2.311` DE) = **+79** verschil (**+43** NL / **+36** DE).
  - Bewezen vanuit Batch B: **3** `eBay.nl`-aanbiedingen.
  - Resterende **76** aanbiedingen staan op Render's persistente schijf `/var/data/affiliate/ebay_offers.json` (lokaal niet toegankelijk) en worden zonder aantoonbaar checkpointbewijs niet aan een batch toegekend.
- **Root cause publieke zichtbaarheid verholpen in PR**: `src/databaseMonitor.js`, `src/parts/VerifiedPartNumberIndex.js` en `src/affiliate/AffiliateOfferResolver.js` lezen voortaan de actieve persistente store (`getEbayOfferStorePath()`) met `mtimeMs`-verversing in plaats van statisch `data/affiliate/ebay_offers.json`.

## 3. High-Yield Ontdekkingswachtrij & Inverted MPN Index

- **Geïndexeerde open catalogusonderdelen (exclusief reeds ACTIEVE eBay-onderdelen)**: **14926** (14926 zero-link vóór live reconciliatie)
- **Nooit eerder op eBay doorzochte zero-linkkandidaten**: **14129**
- **Multi-resultaat sweeps voorbereid**: **58** queries (`limit=50`, `filter=deliveryCountry:NL`, toegelaten verkopers & open series/reparatietermen)
- **Veiligheidsmarge eBay API**: **500** Browse-calls gereserveerd.

| Batch | Onderdelen | GSC-prioriteit | Reparatie/Slijtage | GHS-bewijs |
|---|---:|---:|---:|---:|
| `phase109_batch_01_200` | 200 | 200 | 198 | 90 |
| `phase109_batch_02_200` | 200 | 200 | 13 | 121 |
| `phase109_batch_03_200` | 200 | 200 | 0 | 75 |
| `phase109_batch_04_200` | 200 | 200 | 0 | 0 |
| `phase109_batch_05_200` | 200 | 121 | 79 | 79 |

## 4. Productie-uitvoering vanuit deze werkruimte

- Status: **NOT_EXECUTED** (lokaal ontbreken Render Shell/eBay-credentials; **0** API-calls uitgevoerd).
- Exacte Render Shell-commando's:

```bash
cd /opt/render/project/src && node scripts/phase109_ebay_expansion.mjs --mode reconcile --out-dir /var/data/phase109
cd /opt/render/project/src && node scripts/phase109_ebay_expansion.mjs --mode live --out-dir /var/data/phase109 --safety-margin 500 --batch-id phase109_sweeps_and_b01 --input output/phase109/batches/phase109_batch_01_200.json
```
