# Wave 8 — Nederlandse onderdeelterminologie afgerond

Datum: 10 december 2026
Branch: `feat/wave8-commercial-activation`

## Uitkomst

| Meting | Voor | Na |
| --- | ---: | ---: |
| Onderdelen gecontroleerd | 18.480 | 18.480 |
| Onderdelen met schone Nederlandse naam | 18.308 | 18.480 |
| Resterende onvertaalde onderdelen | 172 | 0 |
| Resterende distincte termen | 164 | 0 |
| Nederlandse dekking | 99,07% | 100,00% |
| Niet-idempotente normalisaties | 0 | 0 |
| Onopgeloste encoding in weergavenamen (U+FFFD) | 0 | 0 |

## Wat is vertaald

172 onderdelen zijn voorzien van een expliciete Nederlandse weergavenaam via de bestaande
override-methode (`data/parts_name_overrides.json`, bron `WAVE8_EXPLICIT_OVERRIDE`).
Daarmee zijn alle 164 resterende termen afgedekt. Voorbeelden:

- `Ignition Module Ey-V` → `Ontstekingsmodule EY-V`
- `Gear Housing (145°, 500 mm)` → `Tandwielhuis (145°, 500 mm)`
- `Multipurpose 80g Grease Tube` → `Universele vettube 80 g`
- `Heat Shrink Tube` → `Krimpkous`
- `Hex hd screw M5x55` → `Zeskantschroef M5x55`
- `ADVANCE X-FLEX Waist Belt - Size Small (S)` → `ADVANCE X-FLEX heupgordel, maat S`
- `2 In 1 Easy Chainsaw Chain Sharpening Tool (4.0mm/ 3/8"LP)` → `2-in-1 kettingslijper (4,0 mm / 3/8" LP)`

Onveranderd gebleven: OEM-onderdeelnummers, modelnamen (MS 441, HS 85, RE 282 Plus),
draadmaten (M6x15,4), maten (500 mm, 3/8"), graden (145°), productspecificaties
(AutoCut C 26-2, PolyCut 28-2, Helicoil, TPE-U95), en de ruwe `part_name`-waarde.

## Restwaarde en redenen

Er resteren geen onderdelen. Vijf namen (drukventiel geel/rood/blauw, messing
holkegelsproeier, vlakstraalsproeier 80-04) waren al volledig Nederlands. De oude
backlogtelde ze toch mee omdat de eenheid `bar` in `2,0 bar` als Engels zelfstandig
naamwoord werd gezien. De controle in `PartNameNormalizer.collectTranslationBacklog`
negeert nu een getal gevolgd door `bar` (drukeenheid). Dat verandert geen enkele
weergavenaam en verzwakt de detectie van Engels/Duitse termen niet.

## Encoding

- 246 ruwe `part_name`-waarden bevatten nog het oorspronkelijke U+FFFD-teken. Dat is
  voor/provenance en blijft bewust ongewijzigd; het aantal is gelijk aan voor de wijziging.
- Geen enkele `part_name_normalized` bevat U+FFFD (0 voor en 0 na).
- Geen dubbele encoding (mojibake) toegevoegd; alle gewijzigde bestanden zijn UTF-8.

## Bestanden

- `scripts/build_wave8_localization.mjs` (nieuw): de 172 expliciete namen met reden per onderdeel.
- `data/parts_name_overrides.json`: 164 nieuwe en 8 bijgewerkte overrides (totaal 418).
- `data/parts_catalog.json`: alleen `part_name_normalized` van de 172 onderdelen; `part_name` en `part_name_de` ongewijzigd.
- `data/parts_translation_backlog.json`: nieuw gemeten lege backlog.
- `data/seo/part_indexation_expansion_56a.json`, `..._wave2_56d.json`, `..._wave4_56i.json`: `clean_name` bijgewerkt.
- `output/phase96/PHASE96_LOCALIZATION.json`: nieuwe meting (100,00%, 0 resterend).
- `src/parts/PartNameNormalizer.js`: eenheid `bar` niet meer als Engels naamwoord in de backlogmeting.

## Controle

`node tests/wave7_revenue_seo_localization.test.js`: 5 van 5 tests groen, inclusief
dekking ≥ 99%, 0 encodinglekken, 0 niet-idempotente normalisaties, ruwe namen intact
en zoekpariteit NL/EN/DE.
