# Fase 118 — Amazon Buy-Button Expansion & First-Link Growth

**Datum:** 2026-12-15 · **Scope:** Amazon.nl en Amazon.de (eBay alleen bestaande vergelijkingsbron) · **Productie:** Render / https://www.stihldecoder.nl

## 1. Samenvatting

Fase 118 maakte bestaande, correct geverifieerde Amazon-aanbiedingen daadwerkelijk bereikbaar als compacte alternatieven naast de primaire koopknop, en zette de bestaande bewijs- en releaseprocedure in voor nieuwe eerste koopmogelijkheden. Er is geen nieuwe affiliate-engine, geen Amazon-scraping, geen nieuwe betaalde infrastructuur en geen wijziging aan eBay-data of eBay-displayregels.

Uitkomst:

- **689 compacte alternatieve kooplinks** op **678 onderdeelpagina's** live gemeten (3× Amazon.nl, 686× Amazon.de; registermeting: 681, waarvan 0 NL en 681 DE), plus **2 overlay-only alternatieven** via de geactiveerde-aanbiedingcontrole (`00009302340` / `B0784GH8Z8` en `30030005217` / `B00977L5N8`): **691 aantoonbaar bereikbare extra directe kooplinks**.
- **678/678** gecontroleerde productiepagina's zonder problemen; **677/678** tonen de compacte alternatievenrij (één pagina heeft door een overlay-kopie met dezelfde ASIN één primaire knop en geen extra rij).
- **34/34** opgeschorte registeraanbiedingen blijven op hun onderdeelpagina verborgen; de **5 opgeschorte overlayaanbiedingen** zijn opnieuw beoordeeld: geen nieuw bewijs, **0 heropend**, zij blijven verborgen.
- Archiefhertoetsing van **9.023 kandidaten** (veldgewijs herstel over alle gedateerde waarnemingen van dezelfde ASIN): **1 nieuw `READY_FOR_ACTIVATION`** (`30030005217` / `B00977L5N8` / Amazon.de, merk `Stihl` uit gedateerde NL-byline). **16** kandidaten kregen nieuw bewijs bovenop de ruwe archiefwaarneming (11× scheepvaart, 13× titel, 4× merk, 1× GTIN).
- Eigenaarrelease **`118a1`** (approval `PHASE118-OWNER-RELEASE-2026-12-15-A1`): dry-run `READY_FOR_ACTIVATION` → apply `ACTIVE` (2026-12-15T02:38:59Z). **1 nieuwe ACTIVE Amazon.de-aanbieding**, zichtbaar als compacte knop `Ook origineel STIHL op Amazon.de` op `/onderdeelnummer/30030005217/`.
- **Nieuwe eerste koopmogelijkheden: 0**; **nieuwe unieke Amazon-onderdelen: 0**; unieke koopbare onderdelen blijft **7.546** (10.934 onderdelen zonder kooplink gemeten). De nieuwe aanbieding is een extra marktplaatsoptie (tier E) voor een onderdeel dat al een Amazon.nl-kooplink had.
- **22/22** in Fase 117/118 geactiveerde aanbiedingen zijn bereikbaar op productie: **11 `VISIBLE_PRIMARY`**, **3 `VISIBLE_ALTERNATIVE`**, **8 `COVERED_BY_IDENTICAL_ASIN_COPY`**, **0 `NOT_VISIBLE`**.

## 2. Meetpunten

| Meetpunt | Resultaat |
|---|---:|
| Bestaande ACTIVE vóór | 3.595 |
| Bestaande ACTIVE na | 3.596 |
| Extra direct bereikbare kooplinks | **691** gemeten (689 op 678 registerpagina's + 2 overlay-only; registermeting 681) |
| Nieuwe zichtbare Amazon.nl-opties | **3** productie gemeten op registerpagina's (registermeting 0) |
| Nieuwe zichtbare Amazon.de-opties | **688** (686 op registerpagina's + 2 overlay-only; registermeting 681) |
| Onderdelen met meerdere koopkeuzes | **813** (effectieve ACTIVE-set; 2.309 primaire opties + 681 alternatieven) |
| Dubbele aanbiedingen onderdrukt | **456** registerduplicaten + 8 geactiveerde DE-kopieën met identieke ASIN als bestaande NL-aanbieding |
| Opgeschorte aanbiedingen correct verborgen | **34/34** registeroffers op 34 onderdelen; **5/5** opgeschorte overlayaanbiedingen blijven verborgen (0 heropend) |
| Onderdelen zonder kooplink onderzocht | **10.934** gemeten (18.480 − 7.546); **22 onderdelen / 41 archiefkandidaten** zonder kooplink hertoetst |
| Kandidaten met nieuw bewijs | **16** (bovenop ruwe archiefwaarneming; veldgewijs herstel: 11× scheepvaart, 13× titel, 4× merk, 1× GTIN) |
| Nieuwe READY-kandidaten | **1** (`30030005217` / `B00977L5N8` / Amazon.de; totaal hertoetst 122 `READY`, waarvan 121 bekend uit Fase 117) |
| Nieuwe ACTIVE Amazon.nl | **0** |
| Nieuwe ACTIVE Amazon.de | **1** |
| Nieuwe unieke Amazon-onderdelen | **0** (2.180 → 2.180) |
| Nieuwe eerste koopmogelijkheden | **0** |
| Unieke koopbare onderdelen totaal | **7.546** (NL 7.546 / DE 3.755; ongewijzigd) |
| Nieuwe GSC-modeldekking | **0 nieuwe koopbare onderdelen per model**: BG 86: 0 · MS 201: 0 · MS 200: 0 · BR 600: 0 · MS 210: 0 · MS 440: 0 · MS 261: 0 · BR 500: 0 · MS 880: 0 · MS 362: 0 · MS 170: 0 · MS 461: 0 · FS 80: 0 · BR 800: 0 · FS 100: 0 · MS 390: 0 · MS 250: 0 · FS 90: 0 · MS 181: 0 · MS 361: 0 (onderdeel `30030005217` is geen modelonderdeel van deze 20 GSC-modellen) |
| Mobiele tests | Groen op geautomatiseerde markup/gedragstests (min-h 44px, `flex-wrap`, max. 3 alternatieven, anker naar `#waar-te-koop-heading`, geen prijs-/voorraadclaims); CI `browser-e2e` groen; geen visuele toesteltest uitgevoerd |
| Scheduler operationeel | **Ja** — laatste geslaagde cyclus 2026-12-15T02:38:59.375Z, niet gepauzeerd, geen kill-switch, 150 runtime-geactiveerde overlay-aanbiedingen, queue 9.023 |
| CI-status | **Groen** — `node-contract-tests`, `trust-audit`, `browser-e2e` op PR #412 (`32f57ad`); PR #409/#410 eveneens groen gemerged |
| PR-nummer | **#409** (UI-uitbreiding + tests), **#410** (meting, hertoetsing, release `118a1`), **#412** (eBay-scope + productieverificatie), **#413** (dit rapport + resultatenlijst) |
| Productiecommit | `203ace44df60cc160cfc414716be5a2dbcf99634` (live gemeten; bevat de functionele Fase 118-code; rapport-PR #413 wijzigt alleen rapport/resultaten/coördinatie) |

## 3. Waarom ACTIVE-aanbiedingen verborgen waren en wat er veranderd is

Onderzoek op de bestaande pagina's en code:

- `getPartAffiliateOffers` hield per marktplaats slechts **één** ACTIVE Amazon-aanbieding over; overige distinct ACTIVE aanbiedingen van dezelfde marktplaats (andere ASIN, merk, verpakking of variant) vielen weg.
- `consolidateOffersForDisplay` dedupliceerde directe aanbiedingen op slot `provider::oemTier::pkgKey` en verborg daardoor het tweede correcte aanbod.
- Amazon.nl en Amazon.de kunnen gelijktijdig beschikbaar zijn; de pagina had al een tweede marktplaatsknop, maar geen compacte lijst voor aanvullende aanbiedingen van dezelfde marktplaats.

Wijziging (bestaande architectuur, geen nieuwe engine):

- `src/search/IntelligentPartsSearchEngine.js`: alle distinct ACTIVE Amazon-aanbiedingen per marktplaats worden doorgegeven; `consolidateOffersForDisplay` splitst in `direct_offers` (één primaire per slot) en `alternative_offers` met `alternative_label`, en telt `suppressed_duplicate_offers`. Alleen Amazon-aanbiedingen worden alternatieven; de bestaande eBay-vergelijkingsweergave (één primaire per eBay-slot) blijft exact ongewijzigd (test `118.3b`).
- Dedupe: identiteit `provider|marketplace|asin`; dezelfde ASIN op een andere marktplaats is een identieke kopie; dezelfde slot + marktplaats + genormaliseerde `raw_product_title` is een duplicaat. Verschillende varianten (bijv. Vollmeißel/Halbmeißel) en verpakkingsvormen (multipack, onderhoudsset) blijven zichtbaar.
- `src/components/PartDetailPageTemplate.js` en `src/components/MarketplaceButtons.js`: primaire knop blijft bovenaan; compacte alternatievenrij (maximaal 3, `min-h-[44px]`, `flex-wrap`, `data-offer-group="alternatives"`, label met OEM/aftermarket/onderhoudsset/multipack + marktplaats) en `+N meer koopoptie(s)`-anker naar de bestaande aanbiedingensectie. Alle alternatieven staan als kaart in de sectie. Amazon-zoeklinks (`Amazon.nl` en `Amazon.de`) en affiliate-disclosure blijven behouden. Geen prijzen, voorraad of levertijden.
- `src/components/RepairAuthorityPageTemplate.js` en `src/components/de/GermanPages.js`: geven de volledige directe lijst door zodat alternatieven ook daar meekomen.

## 4. Productieverificatie

`scripts/phase118_production_verification.mjs` controleert de eigen live HTML (geen Amazon-verzoeken), resultaat in `output/phase118/production_verification.json`:

- **678/678** pagina's: HTTP 200, primaire knop aanwezig (919 primaire knoppen totaal), `min-h-[44px]`, `flex-wrap`, maximaal 3 alternatieven, juiste affiliate-tag per marktplaats, `rel="sponsored nofollow noopener"`, geen prijs-/voorraad-/levertijdclaims, zoeklinks en disclosure aanwezig, geen dubbele `(marktplaats, ASIN)` in de quick-buy-nav. **0 problemen**.
- **689** zichtbare alternatieve links op deze pagina's: **3 Amazon.nl**, **686 Amazon.de**. Registerverwachting was 681 (0 NL / 681 DE); het verschil komt door eerdere overlay-aanbiedingen die als extra alternatief zichtbaar worden.
- Twee productie-overlay-verschillen zijn verklaard en geen fout: op `00009302246` neemt een overlay NL-kopie (`B007TJKHYE`) de primaire knop over, waardoor de DE-kopie met dezelfde ASIN en de NL-listing met identieke titel conform dedupe worden onderdrukt; op `42287106050` is de overlay NL-kopie (`B01H5K2UU0`) primair en blijft de lokale NL-aanbieding (`B086SD992V`) als compact alternatief zichtbaar.
- **34/34** opgeschorte registeroffers zijn afwezig als directe link; **22/22** geactiveerde Fase 117/118-aanbiedingen zijn bereikbaar (11 primair, 3 alternatief, 8 gedekt door identieke ASIN-kopie, 0 niet zichtbaar). De 8 identieke kopieën zijn dezelfde fysieke aanbieding als een bestaande NL-aanbieding; het product blijft direct koopbaar via die NL-kopie en er ontstaat geen dubbele knop.

## 5. Gerichte bewijsaanvulling en onderdelen zonder kooplink

- **10.934** canonieke onderdelen hebben geen enkele directe kooplink (18.480 − 7.546), ongewijzigd t.o.v. de historische indicatie.
- Van de **9.023** archiefkandidaten horen **41 kandidaten** (voor **22 unieke onderdelen** zonder kooplink) bij onderdelen zonder enige kooplink. Deze zijn hertoetst met de bestaande Route A/B/C-poorten; de grootste blokkade blijft `BRAND_NOT_VERIFIABLE` (20 van de 41). Geen van deze 41 leverde een nieuwe eerste koopmogelijkheid op; zij blijven eerlijk `NEEDS_EVIDENCE` of `REJECTED` bij bewezen fout.
- **Veldgewijs herstel** over alle gedateerde waarnemingen van dezelfde ASIN (niet slechts de beste waarneming) leverde 1 nieuw `READY` op: `30030005217` / `B00977L5N8` / Amazon.de. Merk `Stihl` komt uit de gedateerde NL-byline `Merk: Stihl` van dezelfde ASIN (`ARCHIVE_BYLINE`, 2026-11-18T16:56:09Z); NL-levering uit de DE-waarneming; listingwaarneming 2026-11-18T17:49:45Z. Herkomst, waarnemingsdatum en bewijssoort zijn per kandidaat vastgelegd in `output/phase118/phase118_growth_analysis.json`. Geen extern ASIN-document als universele blokkade; geen scraping.
- **Herimplementatie 5 opgeschorte overlayaanbiedingen:** alle vijf opnieuw beoordeeld tegen het archief; geen nieuwe of eerder onbenutte betrouwbare bewijsdata gevonden. **0 heropend**; zij blijven verborgen. (De vijf staan alleen op de productiedisk en zijn niet lokaal per onderdeel uitleesbaar; de interne status toont alleen totalen.)

## 6. Release en productie

- Reproduceerbare kandidaat: `data/affiliate/amazon_owner_release_118a1.json` (1 kandidaat, tier E).
- Dry-run `output/phase118/production/dryrun_118a1.json` → `READY_FOR_ACTIVATION`; apply `output/phase118/production/activate_118a1.json` → `ACTIVE`, 02:38:59Z, `KILL_AMAZON_DE_30030005217`, overlay-totaal 150.
- Productiestand na deploy (`output/phase118/coverage_after.json`, `buyable_after.json`, `continuous_after.json`): Amazon ACTIVE **3.596** (NL **1.638** / DE **1.958**), unieke Amazon-onderdelen **2.180**, gecombineerd **7.546**, overlay **150**, overlay afgekeurd **0**, queue **9.023** (DISCOVERED 8.614, NEEDS_EVIDENCE 40, READY 14, ACTIVE 150, ALREADY_ACTIVE 198, REJECTED 7), `new_active_today` 22 (0 NL / 22 DE), niet gepauzeerd, geen kill-switch, laatste geslaagde cyclus 2026-12-15T02:38:59Z.
- Live productiepagina `/onderdeelnummer/30030005217/`: nieuwe DE-aanbieding `B00977L5N8` zichtbaar als compacte knop `Ook origineel STIHL op Amazon.de` (`ALTERNATIVE_DIRECT`, tag `srihldecode00-21`), naast de bestaande primaire knoppen.

## 7. Conversievriendelijkheid en tests

- Getest zijn de scenario's: alleen Amazon.nl, alleen Amazon.de, Amazon.nl + Amazon.de, Amazon + eBay, meerdere ACTIVE Amazon-aanbiedingen, opgeschorte aanbieding, geen directe kooplink. eBay-offers worden niet als Amazon-alternatief getoond en behouden hun bestaande weergave.
- Primaire koopknop blijft direct zichtbaar; alternatieven compact (max. 3 in de quick-buy-nav, alle als kaart in de sectie), `min-h-[44px]`, `flex-wrap`, geen layout-verschuivingen (bestaande knoppen/klassen), geen overmatige tekst of waarschuwingen.
- Regressietests: `tests/phase118_amazon_buy_options.test.js` (**8/8** groen), `multi_marketplace_buttons` (20/20), `wave6_commercial_and_integrity` (5/5), `phase81_1`, `phase103`, `phase90`, `de3` (26/26), `de10` (12/12), `de_international_parity` (8/8), `phase59d` (6/6); `npm run test:gate` **7/7**; CI groen op PR #409, #410 en #412.

## 8. Bestanden

- Code: `src/search/IntelligentPartsSearchEngine.js`, `src/components/PartDetailPageTemplate.js`, `src/components/MarketplaceButtons.js`, `src/components/RepairAuthorityPageTemplate.js`, `src/components/de/GermanPages.js`.
- Tests: `tests/phase118_amazon_buy_options.test.js`; bijgewerkt `tests/multi_marketplace_buttons.test.js`, `tests/wave6_commercial_and_integrity.test.js`.
- Scripts: `scripts/phase118_growth_analysis.mjs`, `scripts/phase118_production_activation.mjs`, `scripts/phase118_production_verification.mjs`.
- Data/output: `data/affiliate/amazon_owner_release_118a1.json`, `output/phase118/phase118_results.json`, `output/phase118/production_verification.json`, `output/phase118/phase118_growth_analysis.json`, `output/phase118/coverage_after.json`, `output/phase118/buyable_after.json`, `output/phase118/continuous_after.json`, `output/phase118/production/`.

## 9. Acceptatiecriteria

1. Meerdere correct geverifieerde koopopties bereikbaar: **ja** — 691 extra directe links gemeten; 813 onderdelen met meerdere opties in de effectieve ACTIVE-set.
2. Primaire koopknop duidelijk zichtbaar: **ja** — 678/678 pagina's primaire knop aanwezig.
3. Onjuiste, dubbele of opgeschorte aanbiedingen niet getoond: **ja** — 456 duplicaten onderdrukt, 34/34 opgeschorte registeroffers verborgen, 5/5 opgeschorte overlayaanbiedingen verborgen, 0 problemen in productieverificatie.
4. Mobiele weergave overzichtelijk: **ja op geautomatiseerde markup/gedragstests** (44px, flex-wrap, max. 3, anker); geen visuele toesteltest.
5. Bestaande correcte ACTIVE-aanbiedingen behouden: **ja** — 3.595 → 3.596, 3.579 registeroffers ongewijzigd.
6. Kandidaten zonder eerste koopmogelijkheid voorrang: **ja** — 41 kandidaten/22 onderdelen zonder kooplink hertoetst; geen nieuwe eerste koopmogelijkheid aantoonbaar mogelijk zonder nieuw extern bewijs.
7. Beschikbaar nieuw bewijs verwerkt: **ja** — 16 kandidaten nieuw bewijs, 1 nieuw READY (tier E).
8. Volledig toegelaten kandidaten via bestaande releaseprocedure: **ja** — `118a1` dry-run → apply via `activate-released`, 1 geactiveerd.
9. Amazon-worker stabiel: **ja** — scheduler niet gepauzeerd, geen kill-switch, laatste cyclus 02:38:59Z.
10. Productiecontrole bevestigt zichtbare koopmogelijkheden: **ja** — 678/678 pagina's zonder problemen, 22/22 geactiveerde aanbiedingen bereikbaar.
