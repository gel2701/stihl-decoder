# STIHLDecoder — Amazon Fase 104 Eindrapport: GSC-First Direct Buy Expansion

## KPI-overzicht (Nulmeting → Eindstand)

| KPI | Voor | Na | Verschil |
|---|---:|---:|---:|
| Amazon.nl ACTIVE | 1511 | 1524 | +13 |
| Amazon.de ACTIVE | 1768 | 1786 | +18 |
| **Amazon totaal ACTIVE** | **3279** | **3310** | **+31** |
| **Unieke Amazon-onderdelen** | **2014** | **2037** | **+23** |
| **Gecombineerde kooplinks (Amazon ∪ eBay)** | **3395** | **3418** | **+23** |
| eBay ACTIVE (ongewijzigd behouden) | 7894 (1794 ond.) | 7894 (1794 ond.) | 0 |
| Extra GSC-prioriteitsmodellen met betere dekking | — | 0 (0 met nieuwe eerste kooplink) | +0 |
| Live `/dp/`-controles & zoekopdrachten | — | 264 `/dp/` (7 GHS/dealer, 0 GTIN) / 1400 searches | — |

## Opbrengst per herkomstgroep & strikte eerste-kooplinkscheiding

- **Nieuwe eerste directe kooplinks (`Amazon ∪ eBay`)**: **23** onderdelen
- **Extra Amazon-optie op al via eBay koopbaar onderdeel**: **0** onderdelen
- **Extra 2e Amazon-marktplaats op reeds Amazon-gedekt onderdeel**: **0** onderdelen
- **GSC-nieuw (Prioriteit A — 400 zero-link GSC-onderdelen)**: **14** unieke onderdelen geactiveerd (**14** eerste kooplink)
- **GSC-reserve (Prioriteit A Reserve — 200 zero-link GSC-onderdelen)**: **9** unieke onderdelen geactiveerd (**9** eerste kooplink)
- **Evidence-recovery (Prioriteit B — max 100 gerichte `NEEDS_EVIDENCE`)**: **0** unieke onderdelen geactiveerd (**0** eerste kooplink)

## Succespercentage per zoekstrategie

| Zoekstrategie | Searches | Hits met exact MPN | `/dp/`-checks | Geactiveerde offers | MPN-hitratio | `/dp/` → ACTIVE |
|---|---:|---:|---:|---:|---:|---:|
| `EXACT_MPN_FORMATTED` | 1183 | 40 | 74 | 23 | 3.4% | 31.1% |
| `EXACT_MPN_DIGITS` | 712 | 11 | 20 | 7 | 1.5% | 35.0% |
| `OEM_STIHL_FORMATTED` | 646 | 10 | 66 | 1 | 1.5% | 1.5% |
| `UNCHECKED_ALT_ASIN_RECOVERY` | 0 | 0 | 48 | 0 | 0.0% | 0.0% |
| `MODEL_COMPONENT` | 105 | 0 | 49 | 0 | 0.0% | 0.0% |
| `COMPONENT_SHORT` | 55 | 0 | 1 | 0 | 0.0% | 0.0% |
| `EXACT_TITLE_HIT_DP` | 0 | 0 | 3 | 0 | 0.0% | 0.0% |
| `STIHL_COMPONENT_DP_FALLBACK` | 0 | 0 | 3 | 0 | 0.0% | 0.0% |

## Succespercentage per onderdeelcategorie

| Categorie | Searches | Hits met exact MPN | `/dp/`-checks | Geactiveerde offers | MPN-hitratio |
|---|---:|---:|---:|---:|---:|
| `CUTTING_ATTACHMENT` | 515 | 23 | 46 | 17 | 4.5% |
| `FUEL_INTAKE` | 712 | 18 | 55 | 9 | 2.5% |
| `STARTER` | 132 | 5 | 13 | 4 | 3.8% |
| `FILTER` | 52 | 1 | 5 | 1 | 1.9% |
| `GASKET_SEAL` | 178 | 5 | 23 | 0 | 2.8% |
| `CHASSIS_CONTROLS` | 96 | 4 | 17 | 0 | 4.2% |
| `OEM_HARDWARE_COMPONENT` | 327 | 2 | 48 | 0 | 0.6% |
| `ENGINE_CORE` | 26 | 2 | 4 | 0 | 7.7% |
| `HARDWARE_FASTENER` | 480 | 1 | 42 | 0 | 0.2% |
| `CARBURETOR` | 3 | 0 | 5 | 0 | 0.0% |
| `IGNITION` | 112 | 0 | 5 | 0 | 0.0% |
| `EXHAUST` | 56 | 0 | 1 | 0 | 0.0% |
| `CLUTCH_DRIVE` | 4 | 0 | 0 | 0 | 0.0% |
| `OIL_PUMP` | 8 | 0 | 0 | 0 | 0.0% |

## Extra dekking per GSC-prioriteitsmodel

- Geen extra GSC-modeldekking.

## Nieuw geactiveerde aanbiedingen (31)

- `41441950402` (Stihl Rope Rotor) — `amazon.nl` ASIN `B0H1STTSKX` (Taotalhomy, MANUFACTURER_AFTERMARKET, bucket=`GSC_NIEUW_400`, first_link=true)
- `11431950400` (Stihl Rope Rotor) — `amazon.nl` ASIN `B0HK328VFB` (SmLFZA, MANUFACTURER_AFTERMARKET, bucket=`GSC_NIEUW_400`, first_link=true)
- `11210071021` (Stihl Chain Tensioner Kit) — `amazon.nl` ASIN `B0GWK6FVGT` (YINETTECH, MANUFACTURER_AFTERMARKET, bucket=`GSC_NIEUW_400`, first_link=true)
- `36700000072` (14" - Chain 1/4" - 043" - 72 Links - 3670 000 0072 (Picco Micro)) — `amazon.nl` ASIN `B00D79FNY4` (Stihl, GENUINE_STIHL, bucket=`GSC_NIEUW_400`, first_link=true)
- `11193587701` (Stihl Hose) — `amazon.nl` ASIN `B00NVANPWG` (Stihl, GENUINE_STIHL, bucket=`GSC_NIEUW_400`, first_link=true)
- `40020071020` (Stihl Green PolyCut replacement blades (12)) — `amazon.nl` ASIN `B0FMPMZQ2Y` (Stihl, GENUINE_STIHL, bucket=`GSC_NIEUW_400`, first_link=true)
- `40028202300` (Stihl 40028202300 PolyCut 28-2 Mowing Head) — `amazon.nl` ASIN `B0GWTC78ZX` (deawater, MANUFACTURER_AFTERMARKET, bucket=`GSC_NIEUW_400`, first_link=true)
- `40037133011` (Stihl Spool Insert) — `amazon.nl` ASIN `B007TK07KC` (Stihl, GENUINE_STIHL, bucket=`GSC_NIEUW_400`, first_link=true)
- `41446400102` (Stihl Gear Head) — `amazon.de` ASIN `B0D9BCRYYY` (Daaxing, MANUFACTURER_AFTERMARKET, bucket=`GSC_NIEUW_400`, first_link=true)
- `42211410310` (Stihl Prefilter) — `amazon.de` ASIN `B01DFLHT0Y` (Stihl, GENUINE_STIHL, bucket=`GSC_NIEUW_400`, first_link=true)
- `41441950401` (Stihl Rope Rotor) — `amazon.de` ASIN `B0H6J68C6C` (Auratrove, MANUFACTURER_AFTERMARKET, bucket=`GSC_NIEUW_400`, first_link=true)
- `11431950400` (Stihl Rope Rotor) — `amazon.de` ASIN `B0HK328VFB` (SmLFZA, MANUFACTURER_AFTERMARKET, bucket=`GSC_NIEUW_400`, first_link=true)
- `11210071021` (Stihl Chain Tensioner Kit) — `amazon.de` ASIN `B0GWK6FVGT` (YINETTECH, MANUFACTURER_AFTERMARKET, bucket=`GSC_NIEUW_400`, first_link=true)
- `36700000072` (14" - Chain 1/4" - 043" - 72 Links - 3670 000 0072 (Picco Micro)) — `amazon.de` ASIN `B00D79FNY4` (Stihl, GENUINE_STIHL, bucket=`GSC_NIEUW_400`, first_link=true)
- `11151418600` (Stihl Impulse Hose) — `amazon.de` ASIN `B0GRVGCHZF` (cyclingcolors, MANUFACTURER_AFTERMARKET, bucket=`GSC_NIEUW_400`, first_link=true)
- `11433587700` (Stihl Hose) — `amazon.de` ASIN `B0GP8XT21D` (perfektGarten, MANUFACTURER_AFTERMARKET, bucket=`GSC_NIEUW_400`, first_link=true)
- `11336479400` (Stihl Hose) — `amazon.de` ASIN `B0GRVDKXK4` (cyclingcolors, MANUFACTURER_AFTERMARKET, bucket=`GSC_NIEUW_400`, first_link=true)
- `40028202300` (Stihl 40028202300 PolyCut 28-2 Mowing Head) — `amazon.de` ASIN `B0HBPCZZPF` (KLHYTGFA, MANUFACTURER_AFTERMARKET, bucket=`GSC_NIEUW_400`, first_link=true)
- `40037133011` (Stihl Spool Insert) — `amazon.de` ASIN `B0DDH3DT67` (Eawfgtuw, MANUFACTURER_AFTERMARKET, bucket=`GSC_NIEUW_400`, first_link=true)
- `41166400115` (Stihl Gear Head) — `amazon.nl` ASIN `B00TMOJ4C0` (Green Star, MANUFACTURER_AFTERMARKET, bucket=`GSC_RESERVE_200`, first_link=true)
- `11063510701` (Stihl Fuel Tank Cover) — `amazon.nl` ASIN `B0DPKM5D56` (Luxuyvarna, MANUFACTURER_AFTERMARKET, bucket=`GSC_RESERVE_200`, first_link=true)
- `11426567700` (Stihl Chain Catcher) — `amazon.nl` ASIN `B0GM3G4QKR` (AS Axis Spindleon, MANUFACTURER_AFTERMARKET, bucket=`GSC_RESERVE_200`, first_link=true)
- `40028202320` (Stihl 40028202320 PolyCut 18-2 Mowing Head  2.4 mm) — `amazon.nl` ASIN `B0FR558CV6` (Stihl, GENUINE_STIHL, bucket=`GSC_RESERVE_200`, first_link=true)
- `40097102104` (Stihl 40097102104 PolyCut 3-2 Mowing Head For FSA 30 FSA 50 FSA 57 FSE 52  Grass Trimmer) — `amazon.nl` ASIN `B086DW4ZJT` (Stihl, GENUINE_STIHL, bucket=`GSC_RESERVE_200`, first_link=true)
- `41166400115` (Stihl Gear Head) — `amazon.de` ASIN `B00XW5TF6U` (Jardiaffaires, MANUFACTURER_AFTERMARKET, bucket=`GSC_RESERVE_200`, first_link=true)
- `11253500818` (MS340 & MS360 Tank Housing) — `amazon.de` ASIN `B07SG5H921` (QHALEN, MANUFACTURER_AFTERMARKET, bucket=`GSC_RESERVE_200`, first_link=true)
- `41493580800` (Stihl Hose) — `amazon.de` ASIN `B0GJ77D6N5` (Jumplushion, MANUFACTURER_AFTERMARKET, bucket=`GSC_RESERVE_200`, first_link=true)
- `00003500546` (Stihl 00003500546 Fuel Filler cap) — `amazon.de` ASIN `B0HCPM1BZX` (Glewi, MANUFACTURER_AFTERMARKET, bucket=`GSC_RESERVE_200`, first_link=true)
- `11063510701` (Stihl Fuel Tank Cover) — `amazon.de` ASIN `B09N7Z8H3M` (Jardiaffaires, MANUFACTURER_AFTERMARKET, bucket=`GSC_RESERVE_200`, first_link=true)
- `11426567700` (Stihl Chain Catcher) — `amazon.de` ASIN `B0GMKKBBC1` (AS Axis Spindleon, MANUFACTURER_AFTERMARKET, bucket=`GSC_RESERVE_200`, first_link=true)
- `40068201500` (Stihl Spool Insert) — `amazon.de` ASIN `B079GYP28H` (Stihl, GENUINE_STIHL, bucket=`GSC_RESERVE_200`, first_link=true)
