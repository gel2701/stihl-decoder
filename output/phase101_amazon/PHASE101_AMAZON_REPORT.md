# STIHLDecoder — Amazon Fase 101 Eindrapport: Evidence Recovery & Direct Link Activation

## KPI-overzicht

| KPI | Voor | Na | Verschil |
|---|---:|---:|---:|
| Amazon.nl ACTIVE | 1483 | 1484 | +1 |
| Amazon.de ACTIVE | 1687 | 1723 | +36 |
| **Amazon totaal ACTIVE** | **3170** | **3207** | **+37** |
| **Unieke Amazon-onderdelen** | **1949** | **1968** | **+19** |
| Gecombineerde unieke onderdelen (Amazon ∪ eBay) | 3353 | 3353 | +0 |
| Nieuwe eerste kooplinks over beide platformen | 0 | 0 | +0 |
| Extra Amazon-opties op eBay-only onderdelen | 0 | 19 | +19 |
| Extra 2e Amazon-marktplaats op reeds Amazon-gedekte onderdelen | 0 | 18 | +18 |
| `NEEDS_EVIDENCE` → `ACTIVE` (`pass_a` + `dp_recovery`) | — | 20 | +20 |
| Nieuw onafhankelijk bewijs (/dp/ + GTIN/dealer/archief) | — | 129 checks (2 GTIN / 3 dealer-archief) | +129 |
| Extra dekking GSC-prioriteitsmodellen | — | 25 / 25 | +25 |
| Resterende herstelbare `NEEDS_EVIDENCE`-slots | — | 346 | — |
| eBay ACTIVE (ongewijzigd behouden) | 7894 (1794 ond.) | 7894 (1794 ond.) | 0 |

## Onderzoek 5 prioriteitsonderdelen

| Onderdeel | Omschrijving | Gezochte queries (Amazon.de) | Resultaat |
|---|---|---|---|
| `11231200606` | Stihl Carburettor C1Q-S84H | `1123 120 0606`, `STIHL 11231200606`, `"1123 120 0606"` | Enkel afwijkende uitvoeringen (`1123-120-0602` / `C1Q-S75`), fail-closed behouden |
| `42411402803` | Stihl Filter Housing | `4241 140 2803`, `STIHL 42411402803`, `"4241 140 2803"` | Geen geldige single-unit listing met exact MPN |
| `11281401009` | Stihl Filter Cover | `1128 140 1009`, `STIHL 11281401009`, `"1128 140 1009"` | Geen geldige single-unit listing met exact MPN |
| `41801290901` | Stihl Gasket | `4180 129 0901`, `STIHL 41801290901`, `"4180 129 0901"` | Geen listing met exact 4180 129 0901 (wel afwijkende MPN's `4128 129 0900`) |
| `41400071060` | Stihl Carburettor Parts Kit | `4140 007 1060`, `STIHL 41400071060`, `"4140 007 1060"` | Geen geldige listing met exact MPN |

## Extra dekking per GSC-prioriteitsmodel

- `FS 80`: **106 → 114** (+8)
- `MS 661`: **71 → 79** (+8)
- `FS 85`: **105 → 111** (+6)
- `044`: **129 → 131** (+2)
- `046`: **122 → 124** (+2)
- `MS 440`: **117 → 119** (+2)
- `MS 260`: **116 → 118** (+2)
- `MS 460 / 046 Magnum`: **116 → 118** (+2)
- `FS 55`: **116 → 118** (+2)
- `MS 310`: **113 → 115** (+2)
- `MS 390`: **107 → 109** (+2)
- `MS 461`: **107 → 109** (+2)
- `MS 361`: **105 → 107** (+2)
- `MS 362`: **91 → 93** (+2)
- `MS 441`: **74 → 76** (+2)
- `FS 350`: **73 → 75** (+2)
- `TS 420`: **65 → 67** (+2)
- `FS 100`: **65 → 67** (+2)
- `HS 45`: **63 → 65** (+2)
- `BG 86`: **62 → 64** (+2)
- `MS 230`: **132 → 133** (+1)
- `MS 250`: **131 → 132** (+1)
- `MS 180`: **111 → 112** (+1)
- `MS 170`: **103 → 104** (+1)
- `BR 600`: **58 → 59** (+1)
