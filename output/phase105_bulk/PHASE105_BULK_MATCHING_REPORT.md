# STIHLDecoder — Affiliate Bulk Matching Engine Rapport

## 1. Nulmeting → Eindstand (Centraal Affiliate-Register)

| KPI | Voor (Fase 104) | Na (Bulk Engine) | Verschil |
|---|---:|---:|---:|
| Amazon.nl ACTIVE | 1524 | 1596 | +72 |
| Amazon.de ACTIVE | 1786 | 1797 | +11 |
| **Amazon totaal ACTIVE** | **3310** | **3393** | **+83** |
| **Unieke Amazon-onderdelen** | **2037** | **2120** | **+83** |
| **Gecombineerde kooplinks (`Amazon ∪ eBay`)** | **3418** | **3501** | **+83** |
| eBay ACTIVE (ongewijzigd behouden) | 7894 (1794 ond.) | 7894 (1794 ond.) | 0 |
| **Activatie zonder nieuwe externe zoekopdracht** | — | **17 unieke eerste kooplinks** (17 offers) | **+17** |
| **Officiële STIHL-vervangers gekoppeld in UI** | — | **6** bewezen vervangingsrelaties | — |

## 2. Schaalbaarheidsmetrieken & API-verbruik

- **Verwerkte zero-link catalogusonderdelen**: **15062**
- **Nieuwe eerste kooplinks per 1.000 verwerkte onderdelen**: **5.51**
- **Nieuwe eerste kooplinks per 100 externe requests (totaal / incrementeel extern)**: **19.95** / **15.87**
- **Nieuwe eerste kooplinks per uur verwerking**: **212.2** (looptijd: 23.47 min)
- **Externe requests totaal**: **416** (250 bulk-searches + 166 `/dp/`-controles)
- **API-verbruik & beschikbaarheid**: Amazon Creators API calls = **0** (status: `DISABLED`), eBay Browse API calls = **0** (credentials aanwezig: `false`)

### Opbrengst per bron

| Bron | Bulk-searches | `/dp/`-checks | Offers geactiveerd | Nieuwe eerste kooplinks |
|---|---:|---:|---:|---:|
| `local_inverted_dp_cache` | 0 | 0 | 17 | 17 |
| `unchecked_card_de` | 0 | 1 | 0 | 0 |
| `unchecked_card_nl` | 0 | 66 | 0 | 0 |
| `unchecked_search_cards` | 0 | 0 | 24 | 24 |
| `SELLER_SAGENSPEZI` | 4 | 0 | 0 | 0 |
| `SELLER_PERFEKTGARTEN` | 5 | 2 | 1 | 1 |
| `SELLER_CYCLINGCOLORS` | 6 | 0 | 1 | 1 |
| `SELLER_JARDIAFFAIRES` | 1 | 0 | 0 | 0 |
| `SELLER_CTS` | 1 | 0 | 0 | 0 |
| `SELLER_GUBETER` | 2 | 0 | 0 | 0 |
| `SELLER_CANCANLE` | 2 | 0 | 1 | 1 |
| `SELLER_ADEFOL` | 1 | 0 | 0 | 0 |
| `SELLER_HAISHINE` | 2 | 0 | 1 | 1 |
| `SELLER_GREENSTAR` | 2 | 0 | 0 | 0 |
| `OEM_SERIES_NL` | 174 | 55 | 37 | 37 |
| `seller_sweep_nl` | 0 | 34 | 0 | 0 |
| `OEM_SUBGROUP_NL` | 50 | 8 | 1 | 1 |

## 3. Verwerking van alle 15062 onderdelen zonder kooplink

```json
{
  "NEEDS_EXTERNAL_DISCOVERY": 14554,
  "NEEDS_EVIDENCE_EBAY_CACHE": 146,
  "REJECTED_CONFLICT_ONLY": 171,
  "NEEDS_EVIDENCE_UNCHECKED_CARD": 86,
  "NEEDS_EVIDENCE": 16,
  "NEEDS_EVIDENCE_SUPERSESSION_LINK": 6
}
```

## 4. Resterende beperkingen die opschaling tegenhouden

- Geen EBAY_CLIENT_ID / EBAY_CLIENT_SECRET lokaal ingesteld: eBay Browse API bulk-uitbreiding en aspect-verrijking op 149 gecachte eBay NEEDS_EVIDENCE-kandidaten (eBay.nl / eBay.de) zijn lokaal geblokkeerd.
- Geen Amazon Creators API credentials (AMAZON_CREATORS_API_KEY / SECRET) actief: ontdekking en verificatie op Amazon verlopen via rate-limited browser-routes i.p.v. officiële batch-API.
- Exact 1-op-1 MPN-eis & ontbrekende fabrikantnummers in leverancierstitels: veel resterende zero-link onderdelen zijn kleine OEM-bevestigingsdelen of pakkingen zonder gepubliceerd 11-cijferig STIHL-nummer in de marktplaatsspecs.
- Strikte single-unit & niet-conflicterende MPN-regels: multi-MPN SEO-titels zonder bewezen STIHL supersession-relatie blijven fail-closed geblokkeerd.
