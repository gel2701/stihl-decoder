# STIHLDecoder — Fase 100 Eindrapport: Amazon.nl + Amazon.de Direct Affiliate Expansion

## KPI-overzicht

| KPI | Voor | Na | Verschil |
|---|---:|---:|---:|
| Amazon.nl ACTIVE | 1442 | 1483 | +41 |
| Amazon.de ACTIVE | 1614 | 1687 | +73 |
| Amazon totaal ACTIVE | 3056 | 3170 | +114 |
| Unieke Amazon-onderdelen | 1895 | 1949 | +54 |
| Unieke onderdelen met Amazon of eBay | 3340 | 3353 | +13 |
| Onderdelen met nieuwe eerste kooplink | 0 | 13 | +13 |
| Onderdelen met extra Amazon-optie (incl. eBay-only → +Amazon & 2e Amazon-marktplaats) | 0 | 84 | +84 |
| GSC-prioriteitsmodellen met extra dekking | — | 21 | +21 |
| NEEDS_EVIDENCE → ACTIVE | — | 44 | +44 |
| Automatisch aangevuld bewijs (`/dp/` checks) | — | 276 | +276 |
| Resterende open NEEDS_EVIDENCE-slots | — | 373 | — |

## Uitvoering & Resultaten

- **Primaire queue (500 onderdelen)**:
  - Group A (250 eBay-only onderdelen): **250 / 250** live onderzocht op Amazon.de & Amazon.nl (nul bot-blokkades).
  - Group B (250 onderdelen zonder enige kooplink): **250 / 250** live onderzocht op Amazon.de & Amazon.nl.
  - Backfill / reserve-onderzoek: **150** uit `reserve_a` + **120** uit `reserve_b` = **770 unieke onderdelen** live onderzocht + **276 live /dp/-checks** (100 NL / 176 DE).
- **eBay-conservatie**: alle **7894** ACTIVE eBay-aanbiedingen (**1794** onderdelen) zijn 100% ongemoeid gelaten.
- **Modeldekking**:
  - Amazon (alle fitments): **440/507 → 440/507** (`+0`), non-GHS **366/507 → 366/507**.
  - Gecombineerd Amazon + eBay (alle fitments): **445/507 → 445/507** (`+0`).
  - Sterkste modelstijgers: `TS 420` (+12 → 65), `FS 55` (+11 → 116), `TS 410` (+10 → 62), `KM 55` (+9 → 77), `KM 56` (+8 → 58), `TS 440` (+8 → 46), `FS 56` (+7 → 81), `FS 70` (+7 → 60).

## Onderdelen met nieuwe eerste kooplink (13)

- `00003500532` — Stihl 00003500532 Fuel Tank Cap For MS261 MS271 MS291 FS56 HS82 (`B07DYKLL9X`, `amazon.nl`, Haishine)
- `00007163100` — Stihl Backing Plate (`B07HLW4TZW`, `amazon.nl`, Cancanle)
- `11280071600` — Stihl Set Of Gaskets (`B0GVKBZZJH`, `amazon.de`, Risveglio)
- `41340202900` — Stihl Crankcase Drive Side (`B0F36BCX8W`, `amazon.de`, Luxuypon)
- `41401406900` — Stihl Connector (`B0H42JJ4M6`, `amazon.nl`, HaloModora)
- `41407403501` — Stihl Driver (`B08TRK9Q8P`, `amazon.de`, Stihl)
- `42820073600` — Stihl Set Of Pickup Bodies (`B0HKNFSCVK`, `amazon.de`, BJHGWANGM)
- `42820212502` — Stihl Engine Pan (`B0FG7PM8SC`, `amazon.de`, ZXHOZDM)
- `42820301801` — Stihl Cam Wheel (`B0HN5ZH2BP`, `amazon.de`, Glewi)
- `42827003805` — Stihl Backplate (`B0FHFCGYM9`, `amazon.de`, ERIHJOX)
- `42827109020` — Stihl Harness Right (`B0FP46WF4P`, `amazon.nl`, HouseVibe)
- `42827900701` — Stihl Support (`B0GVS23188`, `amazon.de`, Minhe)
- `95120032344` — Stihl Needle Cage 10X14X13 (`B0FJSCB3WV`, `amazon.de`, RUURUU)

## Bestaande eBay-only onderdelen met nieuwe Amazon-link (41)

- `00006700206` — Stihl 00006700206 Banjo Bolt (`B0H4PPWX87`, `amazon.de`, Risveglio)
- `00007908801` — Stihl Loop (`B0FZDGSVGH`, `amazon.de`, AS Axis Spindleon)
- `00007917904` — Stihl Bushing (`B0GHGV15GL`, `amazon.de`, AS Axis Spindleon)
- `11211412200` — Stihl Elbow Connector (`B0827VLBMQ`, `amazon.de`, QHALEN)
- `11211623201` — Stihl Clutch Carrier (`B0HFM6MWFL`, `amazon.de`, Elchuiaby)
- `11216407110` — Stihl Worm (`B0B4CWBP8Z`, `amazon.de`, Luxuypon)
- `11217929101` — Stihl Hand Guard (`B0HRVCY3K7`, `amazon.de`, Vectzeta)
- `11231413200` — Stihl Cooling Plate (`B0CHP5WSHH`, `amazon.de`, Luxuypon)
- `11231415600` — Stihl Baffle Plate (`B0HN6H464M`, `amazon.de`, ToolsEvery)
- `11283500832` — MS440 Tank Housing (`B07PGSKNC9`, `amazon.de`, Hippotech)
- `11357909100` — Stihl Hand Guard (`B07PMRW11K`, `amazon.de`, Hippotech)
- `11357909902` — Stihl Annular Buffer (`B0GL96GJ36`, `amazon.de`, eMagTech)
- `11357916100` — Stihl Collar Screw (`B0C2NFX6BJ`, `amazon.de`, SEEDDFF)
- `11380840903` — Stihl Shroud (`B0CYZRPG5Y`, `amazon.de`, Toefficy)
- `11441401200` — Stihl Air Filter Base (`B0GH26FW2X`, `amazon.de`, Cloudpower)
- `41400203000` — Stihl Engine Housing (`B0HT2ZMTHP`, `amazon.de`, GKBJHGPAXL)
- `41401400617` — Stihl Muffler (`B0GD2KWY6H`, `amazon.nl`, FEARZIE)
- `41401820800` — Stihl Lockout Lever (`B0GQ9CBG8L`, `amazon.de`, URPIZY)
- `41401902010` — Stihl Carrier (`B0CW356L8B`, `amazon.de`, OUKENS)
- `41407113203` — Stihl Drive Shaft (`B0HQPZ5F9S`, `amazon.de`, Hasaller)
- `41407907501` — Stihl 41407907501 Tommy Screw for FS55, FS75 Brushcutters - OEM No. 4140 790 7501 (`B08TRK1B4C`, `amazon.de`, Stihl)
- `41441202301` — Stihl Spacer Flange (`B08TRK2NCM`, `amazon.de`, Stihl)
- `41447108116` — Stihl 41447108116 Metal Cutting Tool Guard For FS55 FS56 FS70 FSA80 FSA120 (`B0DK1G1TL7`, `amazon.de`, Mliong)
- `41477109002` — Stihl 41477109002 ADVANCE universal harness - Standard size (`B00555A23K`, `amazon.de`, Stihl)
- `41477109014` — Stihl 41477109014 ADVANCE PLUS universal harness - one size (`B00FUKBHQQ`, `amazon.de`, Stihl)
- `42017004500` — Stihl Shut-Off Cock 1/4" (`B0H2RDYFSM`, `amazon.de`, MechPort)
- `42017083014` — Stihl Thrust Washer 103Mm (`B0D1Y36Q6X`, `amazon.de`, Toefficy)
- `42261212700` — Stihl Cap (`B08TR75TY6`, `amazon.de`, Stihl)
- `42370343001` — Stihl Piston Ring (`B0H35KDRYT`, `amazon.nl`, HaloModora)
- `42380801602` — Stihl Shroud (`B0HSNBGYPF`, `amazon.de`, EfforPrac)
- `42381602002` — Stihl Clutch (`B00FEZ3HWY`, `amazon.de`, Stens)
- `42381820900` — Stihl Switch Shaft (`B0HLHQ53F3`, `amazon.de`, Qualoramall)
- `42381851500` — Stihl Choke Rod (`B0GY1VCWPL`, `amazon.de`, MechPort)
- `42381901001` — Stihl Rope Rotor (`B0F3DDMPWD`, `amazon.de`, LAERNPU)
- `42387008109` — Stihl Guard (`B0H36H8WLD`, `amazon.de`, SagaSave)
- `42387910600` — Stihl Handle Moulding (`B0H1YW99PB`, `amazon.de`, AS Axis Spindleon)
- `42417608200` — Stihl Tube (`B0FRLY24H3`, `amazon.de`, BIBIJIE)
- `90754783015` — Stihl 90754783015 Pan Head Self-Tapping Screw Is-D4X15 (`B0HPKL6Q5M`, `amazon.de`, PureBowlic)
- `94900007900` — Stihl Multi-Rib Belt 5Pj801Lb (`B085MYHQYL`, `amazon.de`, Cancanle)
- `95120032348` — Stihl Needle Cage 11X14X15 (`B07W14M213`, `amazon.de`, ProPart)
- `95129332382` — Stihl Needle Cage 10X16X13 (`B0F7QVR8ZP`, `amazon.nl`, CCJOZMD)

## Meest voorkomende bewijsblokkades

- `REJECTED:CONFLICTING_MPN`: **945**
- `REJECTED:MULTIPACK_COUNT_EXPLICIT`: **480**
- `MISSING_INDEPENDENT_MPN_EVIDENCE`: **457**
- `REJECTED:COMPONENT_TYPE_MISMATCH (expected piston)`: **48**
- `REJECTED:MULTIPACK_EXTRA_GUARD`: **29**
- `REJECTED:COMPONENT_TYPE_MISMATCH (single gasket vs kit)`: **28**
- `BAD_OR_MISSING_BRAND:Generic`: **24**
- `OUT_OF_STOCK_OR_NO_BUYBOX`: **20**
- `REJECTED:COMPONENT_TYPE_MISMATCH (expected clutch)`: **18**
- `REJECTED:MULTIPACK_TITLE (2x)`: **18**
- `REJECTED:MULTIPACK_TITLE (2 x)`: **13**
- `NOT_LISTED_HTTP_200`: **12**

## Volgende batch: hoogste kans op activatie (top 15)

- `11231200606` — Stihl Carburettor C1Q-S84H MS230 MS230C MS250 MS250C Chainsaw (RESERVE_A, score 521)
- `90754784195` — Stihl Pan Head Self-Tapping Screw Is-D5.3X41 (RESERVE_A, score 517)
- `42411402803` — Stihl Filter Housing (RESERVE_A, score 515)
- `11281401009` — Stihl Filter Cover (RESERVE_A, score 509)
- `41801290901` — Stihl Gasket (RESERVE_A, score 506)
- `90754783016` — Stihl Pan Head Self-Tapping Screw Is-D4X16 (RESERVE_A, score 506)
- `90754783018` — Stihl Pan Head Self-Tapping Screw Is-D4X18 (RESERVE_A, score 503)
- `90744784425` — Stihl Pan Head Self-Tapping Screw Is-P6X19 (RESERVE_A, score 503)
- `41370341500` — Stihl Piston Pin 8X5X22 (RESERVE_A, score 503)
- `90073191135` — Stihl Hexagonal Head Screw (RESERVE_A, score 503)
- `90744784135` — Stihl Pan Head Self-Tapping Screw Is-P5X20 (RESERVE_A, score 503)
- `90744784143` — Stihl Pan Head Self-Tapping Screw Is P6X26 (RESERVE_A, score 503)
- `41374420400` — Stihl Insulating Hose (RESERVE_A, score 503)
- `41400071060` — Stihl Carburettor Parts Kit (RESERVE_A, score 503)
- `97710212620` — Stihl Hose Clamp 36X5 (RESERVE_A, score 503)
