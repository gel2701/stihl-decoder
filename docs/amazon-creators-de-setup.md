# Amazon.de via de officiële Creators API — configuratie en verificatie (DE-3)

Deze gids beschrijft precies wat er nodig is om de bestaande Amazon-integratie voor
`www.amazon.de` te activeren. De code staat al in de repository; zonder de vier
onderstaande omgevingsvariabelen blijft de integratie **fail-closed** en worden er
geen Amazon-aanbiedingen geactiveerd.

Officiële bronnen (geraadpleegd 6 december 2026):

- Creators API documentatie: <https://affiliate-program.amazon.com/creatorsapi/docs>
- Registratie en credentials: <https://affiliate-program.amazon.com/creatorsapi/docs/en-us/onboarding/register-for-creators-api>
- Marketplace-waarde voor Duitsland: <https://affiliate-program.amazon.com/creatorsapi/docs/en-us/locale-reference/germany> (`amazon.de`)
- Token-endpoints per credential-versie: <https://affiliate-program.amazon.com/creatorsapi/docs/en-us/get-started/using-curl>
- Limieten: <https://affiliate-program.amazon.com/creatorsapi/docs/en-us/concepts/api-rates>

## 1. Wat de code al doet

| Onderdeel | Bestand | Gedrag |
| --- | --- | --- |
| OAuth 2.0 client-credentials | `src/affiliate/AmazonCreatorsTransport.js` | Token via `https://api.amazon.co.uk/auth/o2/token` (EU, credential-versie 3.2), scope `creatorsapi::default` |
| API-calls | `src/affiliate/AmazonCreatorsTransport.js` | `POST https://creatorsapi.amazon/catalog/v1/getItems|searchItems`, body met `marketplace: amazon.de` en `partnerTag`, header `x-marketplace: amazon.de` |
| Quotum en pacing | `src/affiliate/AmazonCreatorsClient.js` | Per seconde/dag begrensd, `CREATORS_QUOTA_EXCEEDED` bij overschrijding, geen retry-storm |
| Foutgedrag | beide | 401/403 → `CREATORS_AUTH_ERROR`, 429 → `CREATORS_RATE_LIMITED`, redirect → `CREATORS_REDIRECT`, > 1 MB → `CREATORS_INVALID_RESPONSE` |
| Mock/readiness | `scripts/de3_amazon_creators_probe.mjs` | Zonder credentials een volledige mock-run zonder netwerkverkeer; met credentials `--real` |
| Historische adapter | `src/affiliate/AmazonCreatorsAdapter.js` | Leest `AMAZON_CREATORS_API_KEY` / `AMAZON_CREATORS_API_SECRET`; alleen gebruikt door oudere rapportagescripts |

De marketplace-waarde is in DE-3 gecorrigeerd van `www.amazon.de` naar `amazon.de`,
zoals de officiële locale-referentie voorschrijft.

## 2. Benodigde omgevingsvariabelen

Zet deze in Render → Environment (of lokaal in een niet-gecommitte `.env`). Namen
zoals de code ze leest:

| Variabele | Verplicht | Voorbeeld | Toelichting |
| --- | --- | --- | --- |
| `AMAZON_CREATORS_CLIENT_ID` | ja | `amzn1.application-oa2-client.…` | Credential ID uit Associates Central → Tools → Creators API |
| `AMAZON_CREATORS_CLIENT_SECRET` | ja | `amzn1.oa2-cs.v1.…` | Credential Secret, direct na aanmaken één keer zichtbaar |
| `AMAZON_CREATORS_CREDENTIAL_VERSION` | ja | `3.2` | EU-credentials gebruiken versie 3.2 (token-endpoint `api.amazon.co.uk`) |
| `AMAZON_CREATORS_PARTNER_TAG_DE` | ja | `srihldecode00-21` | Bestaande Duitse partner-tag; moet een geldige store/tracking-ID voor `amazon.de` zijn |
| `AMAZON_ASSOCIATE_TAG_DE` | aanbevolen | `srihldecode00-21` | Wordt gebruikt voor de zichtbare Amazon.de-zoeklinks; valt terug op de vaste DE-tag |

Plaats nooit een sleutel in Git, in een rapport of in een chatbericht. De probe
schrijft alleen de **namen** van ontbrekende variabelen in het rapport.

## 3. Voorwaarden aan de Amazon-kant

1. Ingeschreven en definitief toegelaten tot het Associates-programma voor `amazon.de`.
2. Minimaal 10 gekwalificeerde verkopen in de afgelopen 30 dagen (toegangsvoorwaarde
   voor de API; staat los van de gewone affiliate-links).
3. Creators API-toegang aangevraagd via Associates Central → Tools → Creators API →
   Create Application, alleen door de primaire accounteigenaar.
4. Credentials aangemaakt; ID, Secret en Version direct veilig opgeslagen.
5. Startquotum: 1 request per seconde en 8.640 per dag gedurende de eerste 30 dagen;
   daarna inkomstenafhankelijk tot 10 TPS. `GetItems` accepteert maximaal 10 ASIN's
   per call.

## 4. Stappenplan

1. Render → de webservice `stihl-decoder` → **Environment**.
2. Voeg de vier verplichte variabelen toe en sla op (Render herdeployt automatisch).
3. Controleer lokaal of in de Render-shell:
   ```bash
   node scripts/de3_amazon_creators_probe.mjs --real
   ```
   Verwachte uitvoer: `Modus: REAL`, alle `creators.*`-controles `PASS`, en
   `amazon.availability_is_not_shipping` `PASS`.
4. Controleer dat er geen `CREATORS_AUTH_ERROR` of `CREATORS_RATE_LIMITED` in het
   rapport staat (`data/affiliate/de3_amazon_creators_probe.json`).
5. Start daarna pas een batch die Amazon.de-kandidaten beoordeelt. Een product dat
   `Auf Lager` is, wordt **niet** automatisch een Duitse kooplink: de bestaande
   Two-Gate- en verzendregels blijven gelden.

## 5. Wat de probe bewijst (mock en echt)

- OAuth-tokenaanvraag met `client_credentials` en scope `creatorsapi::default`.
- `GetItems` en `SearchItems` met `marketplace: amazon.de` en de Duitse partner-tag.
- Response-parsing naar ASIN, titel, merk en beschikbaarheid.
- **Beschikbaarheid is geen verzendbewijs**: een kandidaat zonder apart
  `deliveryCountry:DE`-bewijs blijft `NEEDS_EVIDENCE`. Pas met dat bewijs komt de
  kandidaat bij de Two-Gate-controle.

Zonder credentials draait dezelfde controle in MOCK-modus met een geïnjecteerde
HTTP-laag: geen netwerkverkeer, geen sleutel, wel dezelfde codepaden.

## 6. Resterende blokkade

Zolang `AMAZON_CREATORS_CLIENT_ID`, `AMAZON_CREATORS_CLIENT_SECRET`,
`AMAZON_CREATORS_CREDENTIAL_VERSION` en `AMAZON_CREATORS_PARTNER_TAG_DE` ontbreken,
worden **0** Amazon.de-aanbiedingen geactiveerd. Dat is een configuratieblokkade,
geen codefout; de eBay-dekking loopt er niet door vast.
