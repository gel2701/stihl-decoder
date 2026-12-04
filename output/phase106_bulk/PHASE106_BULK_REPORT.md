# STIHLDecoder — Bulk Affiliate Engine 2 Rapport

## 1. Nulmeting → Eindstand (Centraal Affiliate-Register)

| KPI | Voor (Fase 105 / Live main) | Na (Bulk Engine 2) | Verschil |
|---|---:|---:|---:|
| Amazon.nl ACTIVE | 1596 | 1613 | +17 |
| Amazon.de ACTIVE | 1797 | 1821 | +24 |
| **Amazon totaal ACTIVE** | **3393** | **3434** | **+41** |
| **Unieke Amazon-onderdelen** | **2120** | **2161** | **+41** |
| **Gecombineerde kooplinks (`Amazon ∪ eBay`)** | **3501** | **3542** | **+41** |
| Catalogusdekking (%) | 18.94% | 19.17% | +0.23% |
| eBay ACTIVE (ongewijzigd behouden) | 7894 (1794 ond.) | 7894 (1794 ond.) | 0 |

## 2. De 10 verplichte schaal-KPI's

1. **Nieuwe eerste kooplinks (`Amazon ∪ eBay`)**: **41**
2. **Nieuwe ACTIVE-aanbiedingen Amazon / eBay**: **+41** Amazon (+17 NL / +24 DE), **0** eBay
3. **Nieuwe unieke koopbare onderdelen**: **+41** (totaal: **3542** van **18480**)
4. **Catalogusdekking (%)**: **18.94% → 19.17%**
5. **Activatie zonder nieuwe externe requests (0-request)**: **3** aanbiedingen / **3** eerste kooplinks
6. **Nieuwe eerste kooplinks per 100 externe requests**: **5.01** totaal (**4.64** incrementeel over **819** requests)
7. **Extra dekking op GSC-prioriteitsmodellen**: **3783 / 5579** fitment-onderdelen (**67.81%**, Δ = **+2**)
8. **Aantal NEEDS_EVIDENCE -> ACTIVE**: **41**
9. **Nieuwe onafhankelijk bevestigde matches**: **41**
10. **API-verbruik, blokkades & openstaande kandidaten**: eBay Browse = **0** (BLOCKED_NO_LOCAL_CREDENTIALS), Amazon Creators = **0** (DISABLED), Playwright = **819** (674 searches + 145 `/dp/`); resterende zero-link onderdelen = **14938**.

## 3. eBay API-onderzoek & behoud

- **Bevinding lokaal**: `EBAY_CLIENT_ID`, `EBAY_CLIENT_SECRET` en `EBAY_EPN_CAMPAIGN_ID` ontbreken in Windows `Process`/`User`/`Machine` omgevingsvariabelen en er bestaat geen `.env`/`.env.local`; eerdere eBay-fases (`phase102`) verbruikten `5.070 / 5.000` calls op `buy.browse` in een externe geautoriseerde sessie.
- **Actie**: 0 ongeautoriseerde calls gedaan; alle **7894** ACTIVE eBay-aanbiedingen en alle **146** gecachte eBay `NEEDS_EVIDENCE`-kandidaten zijn intact behouden en wel meegenomen in de genormaliseerde cross-reference-index (GTIN's/MPN's).

## 4. Genormaliseerde Cross-Reference-Index & Golven van ≤ 1.000 onderdelen

- Geïndexeerde catalogusonderdelen: **18480** (met GTIN: **699**, bewezen supersessions: **22**, GHS/dealer-bron: **6622**)

| Golf | Onderdelen in golf | Searches | `/dp/`-checks | Eerste kooplinks | Per 100 req | Top-converterende prefixes |
|---|---:|---:|---:|---:|---:|---|
| Golf 1 | 1000 | 75 | 7 | 6 | 7.32 | 0000(+4), 4915(+1), 6375(+1) |
| Golf 2 | 1000 | 90 | 20 | 6 | 5.45 | 0000(+3), 1117(+1), 3003(+1), 6105(+1) |
| Golf 3 | 1000 | 109 | 8 | 3 | 2.56 | 1122(+1), 1137(+1), 1208(+1) |
| Golf 4 | 1000 | 101 | 24 | 6 | 4.8 | 9490(+4), 1125(+1), 6165(+1) |
| Golf 5 | 1000 | 97 | 4 | 3 | 2.97 | 4244(+1), 6301(+1), 0088(+1) |
| Golf 6 | 1000 | 104 | 2 | 2 | 1.89 | 4104(+1), 0000(+1) |

### Opbrengst per bron

| Bron | Searches | `/dp/`-checks | Offers geactiveerd | Nieuwe eerste kooplinks |
|---|---:|---:|---:|---:|
| `unchecked_card_de` | 0 | 76 | 9 | 9 |
| `local_crossref_cache` | 0 | 0 | 3 | 3 |
| `SELLER_SAGENSPEZI` | 17 | 0 | 0 | 0 |
| `SELLER_PERFEKTGARTEN` | 5 | 0 | 0 | 0 |
| `SELLER_CYCLINGCOLORS` | 2 | 0 | 0 | 0 |
| `SELLER_JARDIAFFAIRES` | 1 | 1 | 0 | 0 |
| `SELLER_GUBETER` | 1 | 0 | 0 | 0 |
| `SELLER_ADEFOL` | 1 | 0 | 0 | 0 |
| `SELLER_CANCANLE` | 1 | 0 | 0 | 0 |
| `SELLER_HIPPOTECH` | 1 | 0 | 0 | 0 |
| `SELLER_HAISHINE` | 1 | 0 | 0 | 0 |
| `SELLER_CTS` | 1 | 0 | 0 | 0 |
| `SELLER_GREENSTAR` | 1 | 0 | 0 | 0 |
| `SELLER_HIPA` | 1 | 0 | 0 | 0 |
| `OEM_SERIES_DE` | 33 | 2 | 2 | 2 |
| `SELLER_MCHNIC` | 4 | 0 | 0 | 0 |
| `SELLER_TRADESHOP` | 4 | 0 | 0 | 0 |
| `SELLER_VHBW` | 2 | 0 | 0 | 0 |
| `SELLER_OREGON` | 3 | 0 | 0 | 0 |
| `SELLER_RATIOPARTS` | 2 | 0 | 0 | 0 |
| `SELLER_PROPART` | 1 | 1 | 1 | 1 |
| `GSC_SERIES_DE` | 7 | 0 | 0 | 0 |
| `GSC_SERIES_NL` | 9 | 0 | 0 | 0 |
| `WAVE_1_SERIES` | 60 | 7 | 6 | 6 |
| `WAVE_1_SUBGROUP` | 15 | 0 | 0 | 0 |
| `WAVE_2_SELLER` | 12 | 1 | 1 | 1 |
| `WAVE_2_SERIES` | 37 | 5 | 4 | 4 |
| `WAVE_2_SUBGROUP` | 18 | 1 | 1 | 1 |
| `WAVE_2_EXACT` | 23 | 13 | 0 | 0 |
| `WAVE_3_SERIES` | 80 | 2 | 1 | 1 |
| `WAVE_3_SUBGROUP` | 29 | 6 | 2 | 2 |
| `WAVE_4_MAJOR_SUBGROUP` | 92 | 24 | 6 | 6 |
| `WAVE_4_SERIES` | 9 | 0 | 0 | 0 |
| `WAVE_5_MAJOR_SUBGROUP` | 68 | 1 | 1 | 1 |
| `WAVE_5_SERIES` | 29 | 3 | 2 | 2 |
| `WAVE_6_MAJOR_SUBGROUP` | 102 | 2 | 2 | 2 |
| `WAVE_6_SERIES` | 2 | 0 | 0 | 0 |

## 5. Resterende beperkingen & geblokkeerde routes

- Geen EBAY_CLIENT_ID / EBAY_CLIENT_SECRET / EBAY_EPN_CAMPAIGN_ID lokaal ingesteld (BLOCKED_NO_LOCAL_CREDENTIALS): 146 gecachte eBay NEEDS_EVIDENCE-kandidaten blijven onaangeroerd bewaard.
- Amazon Creators API staat lokaal op DISABLED (MISSING): Amazon-ontdekking gebruikt rate-limited Playwright-routes.
- Overblijvende zero-link onderdelen zijn grotendeels OEM-bevestigingsmateriaal (schroeven, sluitringen, veren, dichtingen) zonder directe 11-cijferige MPN in externe marktplaatstitels.
