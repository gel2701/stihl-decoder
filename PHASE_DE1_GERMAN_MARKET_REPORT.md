# Phase DE-1 — Duitse marktuitbreiding (STIHLDecoder)

**Status:** eerste Duitse versie opgeleverd als **niet-geïndexeerde preview**.
Niet publiek live gezet. Nederlandse functionaliteit en alle bestaande ACTIVE-kooplinks zijn ongewijzigd.

**Datum:** 2026-12-05
**Basis:** `main` @ `d274864` (phase 109b)

---

## 1. Wat er is gebouwd

Eén applicatie, één technische onderdelendatabase, twee talen en twee afzonderlijke affiliate-markten.

| Laag | Bestand | Doel |
| :--- | :--- | :--- |
| Locale-register | `src/i18n/locales.js` | `nl-NL` en `de-DE`, padprefix, hreflang-alternates |
| Vertaalbaarheid | `src/i18n/index.js` | `translate()`, interpolatie, Nederlandse fallback |
| Catalogi | `src/i18n/messages/nl-NL.js`, `de-DE.js` | ±120 interfacestrings per taal |
| Publicatiegate | `src/i18n/dePublication.js` | pilotselectie, Duitse categorieën, noindex-gate, fabrieks-/brandstoflabels |
| Marktcontext | `src/affiliate/MarketContext.js` | scheiding `ships_to_nl` / `ships_to_de`, marktgebonden affiliate-ID's |
| Dekkingscijfers | `src/i18n/dePilotStats.js` | berekende pilotstatistieken, niets geschat |
| Duitse weergave | `src/components/de/GermanLayout.js`, `GermanPages.js` | SSG/SSR-pagina's op bestaande data |
| Routes | `server.js` | `/de/`-boom, 301-normalisatie, noindex-header |
| SEO | `src/components/SeoMeta.js`, `SitemapGenerator.js`, `ModelPageTemplate.js`, `index.html` | hreflang, canonicials, gegate sitemap |
| Rapportage | `scripts/de1_market_report.mjs` → `data/affiliate/de1_market_report.json` | actieve sets per land |
| Tests | `tests/de1_german_market.test.js` (24 asserts) | contracttests |

### Werkende Duitse routes

| Route | Status | Inhoud |
| :--- | :--- | :--- |
| `/de/` | 200 | Duitse homepage, pilotstatistieken, taalkeuze |
| `/de/modelle/` (+ `?q=`, `?kategorie=`) | 200 | modelzoekfunctie met filtering |
| `/de/seriennummer/` (+ `?nr=`) | 200 | serienummer- en onderdeelnummerdecoder |
| `/de/{categorie}/{model}/` | 200 | modeldetailpagina (24 modellen) |
| `/de/{categorie}/{model}/ersatzteile/` | 200 | onderdelenoverzicht met explosietekening-posities |
| `/de/ersatzteil/{11-cijferig}/` | 200/404 | onderdeelpagina met koopopties |
| `/de/rechtliches/` | 200 | affiliate-offenlegung, aanbiederinformatie, datenschutz, haftung |
| `/de/...` onbekend of niet-pilot | 404 | Duitse 404, altijd noindex |
| `/de`, `/de/modelle`, `/de/serienummer`, `/de/rechtliches` | 301 | trailing slash |

Alle Duitse pagina's sturen `X-Robots-Tag: noindex, follow` en `<meta name="robots" content="noindex, follow">`
tot `DE_INDEX_APPROVED=true` is gezet na inhoudelijke goedkeuring. `/de/` staat niet in `sitemap.xml`
zolang die gate dicht is; de Nederlandse sitemap is aantoonbaar ongewijzigd (1.868 URL's, 0 × `/de/`).

### Vertaalprincipes

- Alleen interfaceteksten zijn vertaald. Onderdeelnummers, serienummers, technische waarden,
  catalogusbenamingen en bronverwijzingen worden één-op-één uit de canonieke data getoond.
- Technische waarden verschijnen alleen als de bestaande public-evidence-gate ze als
  `single_value_eligible` aanmerkt; anders zegt de pagina dat er geen belastbare waarde is.
- Duitse terminologie: *Ersatzteile, Motorsäge, Vergaser, Zündkerze, Ölpumpe,
  Explosionszeichnung, Baugruppe, Positionsnummer, Treibgliedstärke, Mischungsverhältnis*.
- Formulering blijft `Bestätigte Kompatibilität`; `Gegarandeerd passend op` komt niet voor.
- Een test controleert dat de Duitse catalogus alle Nederlandse keys dekt en geen Nederlandse copy lekt.

---

## 2. Affiliate-engine per land

`src/affiliate/MarketContext.js` voegt marktcontext toe zonder de bestaande engine te vervangen:

- **NL:** eBay.nl + Amazon.nl, leveringsland NL, tag `srihldecoder2-21`, eBay-rotatie `1346-53482-19255-0`.
- **DE:** eBay.de + Amazon.de, leveringsland DE, tag `srihldecode00-21`, eBay-rotatie `707-53477-19255-0`.
- **Status per land:** `ships_to_nl`, `ships_to_de`, `shipping_evidence_nl`, `shipping_evidence_de`,
  `last_shipping_verified_nl`, `last_shipping_verified_de`.
- **Fail-closed:** een Duitse directe aanbieding vereist een expliciete `ships_to_de`-flag **plus**
  bewijs of verificatietimestamp. Een kale boolean of een Nederlandse status wordt nooit een Duits bewijs.
- **Geen tag-lek:** `validateMarketAffiliateUrl()` wijst een NL-tag op een Amazon.de-link af en een
  Amazon.nl-link op een Duitse pagina. Tests dekken beide richtingen.
- **Bestaande NL-bewijzen blijven geldig:** de bestaande, door de pijplijn geproduceerde
  `shipping_status` / `shipping_to_nl_status` blijven voor NL autoritatief
  (`trustExistingStatus: true`, alleen voor NL). Migratie: **11.328 NL-bewijzen behouden, 0 verloren**.
- **Marketplace-correcte fallbacks:** Duitse pagina's bouwen zoeklinks op eBay.de/Amazon.de met de
  geautoriseerde EPN-campagne `5339245312`; de bestaande Two-Gate-verificatie, caps, kill-switches en
  toestemmingslogica zijn niet aangepast.
- **Kooplinkweergave:** alleen bevestigde levering wordt als directe knop getoond. Ontbrekend bewijs
  levert een expliciet gemarkeerde zoeklink plus de melding dat levering naar Duitsland nog niet
  bevestigd is. Een productmatch wordt nergens als verzendbewijs gepresenteerd.

Er zijn **geen nieuwe Browse API-batches** gestart en **geen nieuwe quota** gebruikt: DE-1 activeert bewust
geen nieuwe Duitse aanbiedingen. Dat is DE-2.

---

## 3. Duitse pilot: 24 modellen

Selectie op bestaande canonieke records, gedocumenteerde onderdelen en al geadjuidiceerde aanbiedingen
(GSC-prioriteitsmodellen en Duitse zoekvraag als aanvullende weging):

MS 170, MS 180, MS 211, MS 230, MS 240, MS 250, MS 260, MS 261, MS 361, MS 362, 044, MS 440, 046,
MS 461, MS 660, FS 55, FS 100, FS 130, FS 240, FS 350, HS 45, BG 56, BG 86, BR 600.

- **2.590 unieke onderdelen** met bronbewijs in deze 24 modellen.
- **1.743 onderdelen** hebben minimaal één actieve aanbieding (productmatch bestaand).
- Niet opgenomen omdat ze niet in de canonieke dataset bestaan: MS 290, MS 460, MS 462, FS 460.
  FS 56, FS 70, HS 56, BG 50 en BR 800 zijn uitgesloten wegens te weinig onderdeeldocumentatie.

---

## 4. Cijfers (`npm run report:de1`)

| Meting | Waarde |
| :--- | :--- |
| ACTIVE Nederland (bevestigde levering NL) | **11.328** |
| ACTIVE Duitsland (bevestigde levering DE) | **0** |
| ACTIVE in beide landen | **0** |
| Nieuwe Duitse Amazon-ASIN's | **0** |
| Nieuwe Duitse eBay-aanbiedingen | **0** |
| Onderdelen met eerste directe Duitse kooplink | **0** |
| Actieve aanbiedingen totaal (Amazon + eBay stores) | 11.346 |
| NL-aanbiedingen zonder NL-leveringsbewijs | 18 |
| Kandidaten `NEEDS_EVIDENCE` voor DE | **4.108 aanbiedingen / 2.604 onderdelen** |
| ↳ daarvan Amazon.de | 1.833 |
| ↳ daarvan EBAY_DE | 2.275 |

**Waarom 0 Duitse ACTIVE-aanbiedingen:** de stores bevatten 1.833 ACTIVE Amazon.de- en 2.275 ACTIVE
EBAY_DE-aanbiedingen, maar al die records bewijzen uitsluitend levering naar Nederland
(`shipping_to_nl_status = SHIPS_TO_NL_CONFIRMED`). Er is geen `ships_to_de`-bewijs. Ze worden daarom
als `NEEDS_EVIDENCE` gerapporteerd en niet als Duitse directe aanbieding getoond. Dat is de correcte
fail-closed uitkomst, geen technisch defect.

### Campagneconfiguratie

- eBay: één geautoriseerde EPN-campagne (`5339245312`) dekt beide programma's; voor DE wordt de
  rotatie-ID `707-53477-19255-0` met `siteid=77` gebruikt. **Geen aanvullende Duitse campagne vereist.**
- Amazon: marktgebonden tags aanwezig (`srihldecoder2-21` / `srihldecode00-21`), geen ontbrekende
  configuratie (`missing: []`).
- Aanbeveling voor DE-2: een Duitse `customid`/sub-ID voor gescheiden rapportage; geen functionele eis.

---

## 5. Validatie

| Check | Resultaat |
| :--- | :--- |
| `node tests/de1_german_market.test.js` | **24/24 geslaagd** (incl. zoek-/decoderresultaten altijd noindex) |
| `node scripts/check_affiliate_consistency.mjs` (Stage A) | geslaagd |
| `node tests/affiliate_quality_gate.test.js` (Stage B) | geslaagd |
| `tests/multi_marketplace_buttons.test.js` | geslaagd |
| `tests/phase81_1_offer_visibility.test.js` | geslaagd |
| `tests/render_www_alignment.test.js` | geslaagd |
| `tests/phase54c_parts_seo.test.js`, `phase54b_homepage_parts_ux.test.js` | geslaagd |
| `tests/phase54d_part_indexation_pilot.test.js`, `phase49a_user_trust.test.js` | geslaagd |
| `tests/phase61d_diagram_honesty.test.js`, `phase54a_h_amazon_link_integrity.test.js` | geslaagd |
| `phase56b` test 11 (geen uncontrolled `/dp/`-links) | geslaagd (nieuwe testbestanden compliant) |

Live rooktest tegen `node server.js` (poort 3001, binding `*:3001`):

```
GET /                                    200  218.857 bytes
GET /kettingzagen/ms-170/                200   52.740 bytes
GET /de/                                 200   23.129 bytes  X-Robots-Tag: noindex, follow
GET /de/modelle/?q=MS+261                200   1 treffer
GET /de/seriennummer/?nr=113012345       200   formaatsignalen
GET /de/seriennummer/?nr=1110 400 7005   200   onderdeelnummer
GET /de/kettingzagen/ms-170/             200   canonical /de/kettingzagen/ms-170/
GET /de/kettingzagen/ms-170/ersatzteile/ 200   200 onderdelen, 39 ms
GET /de/ersatzteil/11104007005/          200   koopopties
GET /de/kettingzagen/ms-150/             404   Duitse 404
GET /de/nope/                            404   Duitse 404
GET /sitemap.xml                         200   0 × /de/
```

Controles op de Duitse onderdelenpagina: 200 onderdeelnummers ongewijzigd weergegeven, 200 eBay.de- en
200 Amazon.de-zoeklinks, **0** eBay.nl/Amazon.nl-links, 0 directe `/dp/`-links zonder DE-bewijs.
Nederlandse modelpagina's: canonical ongewijzigd, hreflang `nl-NL`/`de-DE`/`x-default` alleen voor de 24
pilotmodellen; niet-pilotmodellen krijgen géén Duitse alternate.

### Reeds bestaande, niet door DE-1 veroorzaakte testafwijkingen

Deze falen identiek op een schone `main`-worktree (`/tmp/de1-baseline`, commit `d274864`) en zijn dus
vooraf bestaand:

- `tests/phase54a_parts_amazon_affiliate.test.js` (test 2: provider-tag-verwachting).
- `tests/phase59b_amazon_affiliate_compliance.test.js` (test 2: tag/regionale routing).
- `tests/phase56b_amazon_exact_match_pilot.test.js` test 7 (fallback-dekking 2 ≠ 1; SQLite-pad).
- `tests/phase79b_amazon_buy_buttons.test.js` (hangt/timeout; geen listener, ook op baseline).

---

## 6. Blockers vóór openbare Duitse publicatie

1. **Duitse verzendbewijzen ontbreken.** Zonder `ships_to_de` + bewijs blijft elk Duits aanbod
   `NEEDS_EVIDENCE`; de Duitse preview toont daarom zoeklinks in plaats van directe koopknoppen.
2. **Volledige Anbieterkennzeichnung (§ 5 DDG).** Naam en adres van de aanbieder en een directe
   contactmogelijkheid moeten worden aangevuld; `/de/rechtliches/` benoemt deze eis expliciet.
3. **Duitse datenschutzpagina.** Deutsch rechtlich wäre eine eigene Datenschutzseite nötig; nu verwijst
   `/de/rechtliches/` naar `/privacy` (NL).
4. **Inhoudelijke review.** `DE_INDEX_APPROVED=true` pas zetten na redactionele goedkeuring van de
   Duitse copy per pilotmodel.

---

## 7. Vervolgopdracht DE-2 (concreet)

1. **DE-verzendbewijs uitvoeren** voor de 4.108 kandidaten (1.833 Amazon.de, 2.275 EBAY_DE):
   eBay Browse `filter=deliveryCountry:DE` per marktplaats, Amazon.de-leveringscontrole via de
   geautoriseerde product-API. Resultaat wegschrijven als `ships_to_de`, `shipping_evidence_de`,
   `last_shipping_verified_de`; quotum vooraf begrenzen en batchen.
2. **EBAY_NL/Amazon.nl cross-border check** voor aanbiedingen die aantoonbaar naar DE verzenden;
   alleen bij een expliciet DE-bewijs als Duitse aanbieding tonen.
3. **Activatiepipeline uitbreiden** met marktparameter, zodat Two-Gate, caps en kill-switches per
   markt blijven gelden en een NL-bewijs nooit als DE-bewijs wordt hergebruikt.
4. **Aanbiedingsdekking maximaliseren** voor de 24 pilotmodellen (1.743 onderdelen hebben al een
   productmatch); daarna pilot uitbreiden met MS 460/MS 462/FS 460 zodra die records bestaan.
5. **Duitse juridische en privacy-pagina's** afronden (Impressum/DDG, Datenschutzerklärung).
6. **Indexatie openen** (`DE_INDEX_APPROVED=true`) en de 25 Duitse URL's aan de sitemap toevoegen,
   inclusief `x-default`-controle in Search Console (Duitsland).
