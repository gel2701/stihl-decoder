# STIHLDecoder — Fase 108: eBay Production Recovery & High-Yield Affiliate Activation

## 1. Nulmeting → Eindstand (actuele `main`)

| KPI | Voor (Live `main` `871119b`) | Na (Fase 108) | Verschil |
|---|---:|---:|---:|
| Amazon.nl ACTIVE | 1613 | 1619 | +6 |
| Amazon.de ACTIVE | 1821 | 1833 | +12 |
| **Amazon totaal ACTIVE** | **3434** | **3452** | **+18** |
| eBay ACTIVE (ongewijzigd behouden) | 7894 (5619 NL / 2275 DE) | 7894 (5619 NL / 2275 DE) | 0 |
| **Unieke koopbare onderdelen (`Amazon ∪ eBay`)** | **3542** | **3554** | **+12** |
| **Publiek bereikbare ACTIVE-onderdelen (incl. Fase 107/107B-tabs)** | **3303** | **3310** | **+7** |

## 2. eBay-productieconfiguratie & Render-batches

- **Lokaal vs. Render**: `EBAY_CLIENT_ID`, `EBAY_CLIENT_SECRET`, `EBAY_EPN_CAMPAIGN_ID`, `RENDER_API_KEY` en `RENDER_DEPLOY_HOOK` ontbreken lokaal in Windows-omgevingsvariabelen, `.env` en GitHub Secrets. Productie-OAuth (`YES`), Browse-zoekopdrachten en campagne `5339245312` zijn door de eigenaar in Fase 107 in Render Shell bevestigd, maar zijn vanuit deze lokale werkruimte niet direct aanroepbaar (`BLOCKED_NO_LOCAL_CREDENTIALS`, **0** ongeautoriseerde eBay-verzoeken).
- **Gededupliceerde productiebatches klaar voor Render Shell**:
  1. `output/phase108/batches/queue_50_render.json` (**40** nog open `ms_362` GSC-onderdelen zonder directe link).
  2. `output/phase108/batches/ebay_ne_146_render.json` (**146** eBay `NEEDS_EVIDENCE`-onderdelen vooraf verrijkt met bekende `item_id`s, GHS-archieflinks, GTIN's en modellen zodat Render zonder zoekquotumverspilling `getItem`-verificatie kan draaien).
  3. `phase102 queue_59_resume`: alle **10/10** onderdelen zijn al via Amazon gedekt en uit de actieve eBay-wachtrij ontdubbeld.

## 3. Publieke koopbaarheid (Fase 107 & 107B controle)

- Nieuwe ACTIVE-onderdelen **mét** bewezen publieke kooproute: **7**
- Bestaande ACTIVE-onderdelen met nieuw herstelde publieke kooproute in deze fase: **0**
- Nieuwe ACTIVE-onderdelen **zonder** publieke route (geen modelrecord/fitment verzonnen): **5**

## 4. De 11 KPI's (Fase 108)

1. Nieuwe ACTIVE `eBay.nl`: **0** (geblokkeerd zonder lokale Render/eBay-credentials)
2. Nieuwe ACTIVE `eBay.de`: **0** (geblokkeerd zonder lokale Render/eBay-credentials)
3. Nieuwe ACTIVE `Amazon`: **+18** (+6 NL / +12 DE)
4. Nieuwe eerste kooplinks (`Amazon ∪ eBay`): **+12**
5. Nieuwe publiek bereikbare koopbare onderdelen: **+7** (3310 / 3554)
6. `NEEDS_EVIDENCE → ACTIVE`: **18**
7. eBay-productiebatches: **0** lokaal uitgevoerd, **2** opgeschoonde Render-batches gereed (`queue_50_render.json`, `ebay_ne_146_render.json`)
8. API-verbruik & quotum: eBay Browse = **0** (quotum onbekend vanuit lokale werkruimte), Playwright = **372** (331 searches + 41 `/dp/`)
9. Nieuwe eerste kooplinks per 100 requests: **3.23**
10. Extra GSC-prioriteitsmodeldekking: **3784 / 5579** (**67.83%**, Δ = **+1**)
11. Resterende geblokkeerde eBay-kandidaten / open catalogus: **146** / **14926**

### Opbrengst per hoogrenderende route

| Bron / Route | Searches | `/dp/`-checks | Offers geactiveerd | Nieuwe eerste kooplinks |
|---|---:|---:|---:|---:|
| `ne17_recheck` | 0 | 20 | 7 | 7 |
| `ne17_cross_mkt` | 0 | 20 | 6 | 0 |
| `HY_CHAINS` | 32 | 0 | 0 | 0 |
| `HY_BARS` | 6 | 0 | 0 | 0 |
| `HY_OILS` | 7 | 1 | 1 | 1 |
| `HY_FILES` | 7 | 0 | 0 | 0 |
| `HY_TOOLS` | 6 | 0 | 0 | 0 |
| `HY_PPE` | 2 | 0 | 0 | 0 |
| `HY_BELTS` | 15 | 0 | 0 | 0 |
| `HY_WASHER` | 6 | 0 | 0 | 0 |
| `Q50_MS362_GSC` | 80 | 0 | 0 | 0 |
| `EBAY_NE_146_POOL` | 170 | 0 | 0 | 0 |
| `zero_req_cache_recovery` | 0 | 0 | 4 | 4 |
