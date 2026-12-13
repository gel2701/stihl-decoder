# DE-18 — Duits zoekverkeer en meetbare doorklikken

Faseverslag. Basis: DE-17, mergecommit `8cdb058`. Dit verslag legt vast wat is
gemeten en wat is gewijzigd; de productiecontrole na de deploy staat in de
oplevering van de fase.

## 1. Gemeten uitgangspunt (extern bevestigd)

De cijfers voor 8–10 december 2026 zijn via de geautoriseerde GSC-integratie van
de eigenaar bevestigd en hier als externe baseline gebruikt. Deze omgeving heeft
zelf **geen** GSC-credentials (`GSC_SERVICE_ACCOUNT_JSON` ontbreekt), dus er is
niets aangevuld of geschat.

| Pagina of query | Vertoningen | Klikken | Positie |
| --- | --- | --- | --- |
| STIHL 044 | 68 | 1 | 7,5 |
| MS 230 | 44 | 0 | 10,4 |
| MS 261 | 38 | 0 | 9,2 |
| `stihl 044 technische daten` | 33 | — | 7,6 |
| `stihl 066 technische daten` | 15 | — | 6,4 |
| `stihl serienummer prüfen` | 9 | — | — |

De eigen gecommitte export (`data/gsc/gsc_export_2026-11-02_2026-11-29.json`)
laat voor 2–29 november 4.002 vertoningen en 143 klikken zien, met 2 Duitstalige
queries. Dat is een andere periode en een andere bron; de twee zijn hier niet
samengevoegd.

## 2. Wat er technisch misging

De vier prioriteitspagina's waren indexeerbaar (`index, follow`) en hadden een
unieke URL, maar:

1. **Geen kooproute op de modelpagina.** `/de/kettingzagen/044/` bevatte 0
   `amazon.de`-links, 0 `ebay.de`-links en 0 affiliateklik-handlers. De
   onderdelenpagina (`/de/kettingzagen/044/ersatzteile/`) had er 1220 en 1255.
   De pagina waar het Duitse zoekverkeer landt, kon dus niet doorklikken.
2. **Eén gedeelde meta-omschrijving.** Alle Duitse modelpagina's gebruikten
   dezelfde description; de titel was `STIHL {model}: Technische Daten &
   Ersatzteile`. Twee modellen hadden dus hetzelfde snippet.
3. **De serienummerpagina noemde de zoektaak niet.** De titel was "STIHL
   Seriennummer entschlüsseln", terwijl bezoekers op "stihl seriennummer prüfen"
   zoeken.
4. **De klikmeting was niet op land gesplitst.** Het GA4-event
   `affiliate_click` stuurde het marketplace-domein, maar geen markt, geen taal
   en geen knoptype. Daarnaast stuurde `site_click` de volledige URL van elke
   klik, dus ook de affiliate-URL met tag, en vuurde hij óók op affiliateklikken.

## 3. Wijzigingen

- `src/components/de/GermanPages.js`
  - `buildGermanModelMeta`: titel en description per model uit belegde feiten
    (aantal onderdeelnummers, aantal bouwgroepen, bouwserie). De description
    blijft onder 158 tekens en belooft geen technische waarde.
  - `collectGermanBuyableParts`: maximaal 6 onderdelen met een **bevestigd
    Duits direct aanbod** voor de kooproute; de scan is begrensd op 60
    onderdelen, dus een model met 330 onderdelen blijft snel (17 ms lokaal).
  - Nieuwe sectie "Ersatzteile direkt kaufen" op de modelpagina, met
    onderdeelnummer, naam, de bestaande Duitse aanbodblokken en een link naar de
    volledige onderdelenlijst.
  - Serienummer-sectie linkt nu naar `/de/seriennummer/`.
  - De decoderpagina heeft de titel `STIHL Seriennummer prüfen: Format, Werk &
    Baujahr` en een description die de bewijsgrens noemt.
- `src/components/de/GermanLayout.js`: `resolveGermanOffers` is de enige
  plek die het Duitse aanbod bepaalt; `renderGermanOfferBlock` gebruikt die
  uitkomst, zodat een pagina nooit een onderdeel kan tonen dat het blok zelf zou
  achterhouden.
- `src/components/SiteAnalytics.js`
  - `affiliate_click` stuurt nu `market` (NL/DE, afgeleid van het
    marketplace-domein), `locale` (pagina-taal) en `button_type`
    (`BUY_DIRECT` / `SEARCH_FALLBACK`).
  - `site_click` slaat affiliateklikken over (geen dubbel event) en stuurt van
    externe links alleen de host, dus nooit een affiliate-URL met tag.
- `src/components/SiteAnalyticsInjector.js`: cacheversie naar `?v=de18-1`.
- `src/i18n/messages/de-DE.js`: nieuwe Duitse teksten.
- `tests/de18_german_conversion.test.js`: 13 contractchecks.

## 4. Kooproute per prioriteitsmodel

Aantal onderdelen met een Duitse koopoptie in de productiesnapshot van
13 december 2026 (`/api/database-monitor/buyable-parts.json`):

| Model | Onderdelen | Duits koopbaar | Alleen NL | Geen koopoptie |
| --- | --- | --- | --- | --- |
| 044 | 330 | 201 | 84 | 45 |
| MS 230 | 247 | 162 | 52 | 33 |
| MS 261 | 247 | 130 | 83 | 34 |
| 066 | 300 | 173 | 81 | 46 |

Totaal: 1.124 onderdelen, 666 met een Duitse koopoptie, 300 alleen Nederlands,
158 zonder koopoptie. De kooproute op de modelpagina put uit de 666.

## 5. Affiliategroei

De snapshot noemt 7.485 koopbare onderdelen voor NL en 2.825 voor DE; 4.660
onderdelen zijn alleen in Nederland koopbaar. Voor de vier prioriteitsmodellen
gaat het om 300 onderdelen.

Geen daarvan is geactiveerd: activatie vereist een bevestigde Duitse levering
plus een onafhankelijke ASIN-identiteit (Two-Gate). DE-12/DE-13 stelden al vast
dat 0 van de 209 alternatieve listings een onafhankelijke bron heeft, en er zijn
geen eBay-credentials in deze omgeving. Ontbrekend bewijs blijft
`NEEDS_EVIDENCE`.

## 6. Controles

| Controle | Uitkomst |
| --- | --- |
| `node tests/de18_german_conversion.test.js` | 13/13 |
| `node tests/de1_german_market.test.js` | 24/24 |
| `node tests/de4_german_production_launch.test.js` | 15/15 |
| `node tests/de9_german_growth.test.js` | alles groen |
| `npm run test:gate` | 7/7 |
| `node --check` op alle gewijzigde bestanden | schoon |

## 7. Wat deze fase niet doet

- Geen nieuwe ASIN's of eBay-items zonder bewijs.
- Geen technische waarden toevoegen die geen primaire bron hebben.
- Geen extra analytics-dienst en geen nieuwe consentinstelling.
- Geen wijziging aan de DE-17-monitor of aan de verversingsplanning.
