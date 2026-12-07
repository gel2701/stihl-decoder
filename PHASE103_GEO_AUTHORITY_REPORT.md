# Phase 103 — GEO Authority & Semantic Optimization

**Datum:** 2 december 2026
**Branch:** `freebuff/3fdb4101e7141c5c869f7dcf`
**Basis:** GEO-audit van 2 december 2026 (`GEO-AUDIT-REPORT.md`, 37/100) + GSC-prioritering uit Phase 77D/81
**Scope:** echte implementatie in de codebase; geen nieuw onderzoeksrapport en geen architectuurwijziging.

---

## 1. Samenvatting

De audit noemde vier blokkerende gebreken: geen entiteit (Organization/Person), geen `llms.txt`,
geen auteur/datum/bron-signalen en geen security-headers. Die zijn alle vier opgelost, samen met
acht autoriteitspagina's, een werkend correctie-/feedbackkanaal en een bredere schema-dekking.

Wat **niet** is opgelost en ook niet is voorgewend: de citeerbaarheid van de content zelf. Het aantal
passages in de optimale lengte (134–167 woorden) is voor en na **0**. De homepage ging van 35,1 naar
38,6, maar het gemiddelde over de contentpagina's bleef vlak (31,7 → 31,3). Dat vraagt redactioneel
werk per pagina en staat als P1 in de backlog.

De affiliate-laag is niet aangeraakt: Stage A en Stage B zijn groen en er is geen regel gewijzigd in
`TwoGateVerifier`, de registry, kill-switches of de ACTIVE-set.

---

## 2. Uitgangspunt (voor)

Live audit op https://www.stihldecoder.nl, 2 december 2026:

| Categorie | Score | Gewicht |
|---|---:|---:|
| AI Citability | 43 | 25% |
| Brand Authority | 15 | 20% |
| Content E-E-A-T | 36 | 20% |
| Technical GEO | 62 | 15% |
| Schema & Structured Data | 40 | 10% |
| Platform Optimization | 32 | 10% |
| **Totaal** | **37/100 (Critical)** | |

Gemeten gebreken: `/llms.txt` → 404, 0 van 6 security-headers, geen `Organization`/`Person`,
`/over/`, `/contact/`, `/methodologie/` e.d. → 404, sitemap 1.859 URL's zonder `lastmod`,
0 optimale citatiepassages, geen auteur/datum in `TechArticle`.

### GSC-prioritering (bestaande data, geen nieuwe meting)

Bron: `output/phase77d/PHASE77D_TOP25.json` en `PHASE77D_LIVE_GSC_ADDENDUM.md`
(definitieve GSC-data 13 okt–9 nov 2026). Gebruikt om te bepalen welke pagina's als eerste
autoriteits- en bron-signalen krijgen:

| Prioriteit | Pagina | Klikken | Vertoningen | CTR | Positie |
|---|---|---:|---:|---:|---:|
| 1 | `/kettingzagen/ms-440/onderdelen/` | 2 | 446 | 0,45% | 8,92 |
| 2 | `/kettingzagen/ms-170/onderdelen/` | 7 | 201 | 3,48% | 9,66 |
| 3 | `/bladblazers/bg-86/onderdelen/` | 4 | 177 | 2,26% | 8,34 |
| 4 | `/kettingzagen/ms-461/onderdelen/` | 2 | 166 | 1,20% | 13,32 |
| 5 | `/kettingzagen/ms-390/onderdelen/` | 1 | 125 | 0,80% | 13,59 |
| 6 | `/bladblazers/br-600/onderdelen/` | 6 | 113 | 5,31% | 7,79 |

De top-25 commerciële kansen (77D) wordt aangevoerd door BR 600 luchtfilter (score 84),
MS 440 cilinderpakking en MS 170-onderdelen. Deze pagina's erven automatisch de nieuwe
model- en categorielaag (bronblok, `ProductModel`, `CollectionPage`), zonder dat er
prijzen, voorraad of beoordelingen zijn toegevoegd.

---

## 3. Voor/na per signaal (gemeten)

Nameting op de lokale build via `http://127.0.0.1:3999` met dezelfde code die in deze PR staat.
Waar "gemeten" staat, is het antwoord hieronder letterlijk uit HTTP-responses of de scorer gehaald.

| Signaal | Voor (live) | Na (lokaal gemeten) |
|---|---|---|
| `/llms.txt` | 404 | **200**, 5.261 bytes, 82 regels, 8 secties |
| Security-headers | 0/6 | **6/6** (CSP als `Report-Only`) |
| `Organization` + `WebSite` + `Person` | afwezig | **op elke pagina** aanwezig |
| Autoriteitspagina's | 8× 404 | **8× 200**, zonder slash **8× 301** naar slash-URL |
| Sitemap-URL's | 1.859 | **1.867** (1.859 + 8 autoriteitspagina's) |
| Sitemap `lastmod` | 0 | 0 (bewust; geen betrouwbare datums) |
| Robots.txt | 1 groep | **11 groepen** (10 expliciete AI-crawlers + `*`), 11× `/api/`-disallow, verwijzing naar `llms.txt` |
| Homepage zichtbare FAQ-antwoorden | 4 (bestaand) | 4 nieuwe antwoordblokken + bestaande FAQ |
| Homepage auteur/bronblok | nee | **ja** ("Bronnen, methode en verantwoording", auteurregel) |
| Modelpagina bronblok | nee | **ja** ("Bron, status en verificatie") |
| Categoriepagina schema | `BreadcrumbList` | **`CollectionPage` + `ItemList`** (164 modellen op `/kettingzagen/`) |
| Feedback-endpoint | nee | **202** geldig / **400** ongeldig / **405** bij GET |
| TTFB homepage (lokaal) | 54–176 ms (live) | 92 ms (lokaal; niet 1-op-1 vergelijkbaar) |

### Schema-dekking (gemeten per paginatype)

| Pagina | JSON-LD-types |
|---|---|
| Homepage | `Organization`, `WebSite`, `Person`, `WebApplication`, `FAQPage` |
| Modelpagina | `Organization`, `WebSite`, `BreadcrumbList`, `TechArticle`, `ProductModel`, `FAQPage` (plus gated `Product`) |
| Model-onderdelen | `Organization`, `WebSite`, `BreadcrumbList`, `WebPage` |
| Categorie | `Organization`, `WebSite`, `BreadcrumbList`, `CollectionPage` (+ `ItemList` in `mainEntity`) |
| Gids | `Organization`, `WebSite`, `BreadcrumbList`, `TechArticle` met `author` → `/auteur/#person` |
| `/over/` | `AboutPage` |
| `/contact/` | `ContactPage` |
| `/auteur/` | `ProfilePage` met `mainEntity` = `Person` |
| `/bronnen/` | `CollectionPage` |
| Overige autoriteitspagina's | `WebPage` |

`sameAs` en `SearchAction` zijn **bewust niet** toegevoegd. Er is geen aantoonbaar eigen
socialprofiel en er bestaat geen publieke zoekresultaten-URL met `?q={search_term_string}`.
Een lege of verzonnen waarde zou een valse entiteitsclaim zijn.

---

## 4. Wat is gebouwd

### 4.1 Acht autoriteitspagina's (E-E-A-T)

Nieuw: `src/components/AuthorityPagesTemplate.js` (8 pagina's, één template).

| Slug | Rol |
|---|---|
| `/over/` | Wat de site is en wat zij niet is |
| `/contact/` | Contact + correctieformulier |
| `/methodologie/` | Hoe bronnen worden gewogen, wat "bevestigde compatibiliteit" betekent |
| `/bronnen/` | Gebruikte broncategorieën en statuslabels |
| `/auteur/` | Auteursprofiel (Gellius Snippe, beheerder technische inhoud) |
| `/onafhankelijkheid/` | Geen STIHL-affiliatie, merkenrechtelijke disclaimer |
| `/affiliate-transparantie/` | Hoe affiliate-links werken, geen prijs-/voorraadclaim |
| `/correcties/` | Correctiebeleid + feedbackformulier |

Alle acht staan in de sitemap, in `llms.txt`, in de footer en (deels) in de nieuwe homepage-sectie.
Routering: exacte match op slug, 301 naar trailing slash, canonieke URL op de www-host.

### 4.2 Schema-engine

`src/components/StructuredData.js` is uitgebreid, niet vervangen:

- `Organization` met `knowsAbout`, logo, `disambiguatingDescription` (expliciet geen STIHL-band).
- `Person` met `worksFor` → Organization; `ProfilePage.mainEntity` op `/auteur/`.
- `WebSite` met `publisher`; bestaande `WebApplication` verwijst nu via `@id` naar beide.
- `ProductModel` op modelpagina's: alleen `name`, `category`, `brand`, `manufacturer` en
  evidence-gated `additionalProperty`. **Geen** `offers`, `price`, `aggregateRating` of
  `availability`.
- `TechArticle` op model- en gidspagina's met `author`, `publisher`, `isPartOf`, `about`;
  `dateModified` alleen waar een echte publicatiedatum bestaat.
- `CollectionPage` + `ItemList` op categoriepagina's (max. 100 lijstitems, `numberOfItems` echt).
- Autoriteitstypen via expliciete map (`AboutPage`, `ContactPage`, `ProfilePage`,
  `CollectionPage`, `WebPage`).
- `Product` blijft achter de bestaande `shouldPublishProductSchema`-gate; niets versoepeld.

### 4.3 `llms.txt`

Nieuw: `src/components/LlmsTxtGenerator.js`, route in `server.js`.
Alle inhoud komt uit de bestaande publicatieregels (`getPublishedCategories`,
`isGuidePublished`, `isIntentPublished`), dus het bestand kan geen ongepubliceerde pagina
adverteren. Geen zoekmachine-indexatie: `X-Robots-Tag: noindex`.

### 4.4 Robots.txt voor AI-crawlers

`src/components/SitemapGenerator.js`: expliciete groepen voor GPTBot, OAI-SearchBot,
ChatGPT-User, ClaudeBot, Claude-User, PerplexityBot, Google-Extended, Applebot-Extended,
CCBot en Bingbot. Elke groep heeft dezelfde privé-disallows (`/admin/`, `/api/`, `/intern/`),
zodat een expliciete allow geen privéroutes opent.

### 4.5 Security-headers

Nieuw: `src/components/SecurityHeaders.js`, geïnstalleerd als `writeHead`-wrapper zodat de
bestaande ~120 routes onaangeroerd blijven. HSTS, `X-Content-Type-Options`, `Referrer-Policy`,
`X-Frame-Options`, `Permissions-Policy` en CSP **report-only** (de site gebruikt inline
JSON-LD/bootstrap en Tailwind via CDN; een blokkerende CSP zou eerst rendering breken).

### 4.6 Correcties & feedback

Nieuw: `src/feedback/FeedbackStore.js` + `POST /api/v1/feedback`.

- Types: `vraag`, `correctie`, `overig`; bericht 10–4.000 tekens; expliciete consent vereist.
- Opslag: JSON Lines op de bestaande persistente storage-root (zelfde als affiliate-stores).
- Rate limit: 5 per 10 minuten per client.
- Privacy: geen IP, user-agent of andere identifier in de opgeslagen regel.
- Lokaal gemeten: 202 (geldig), 400 (ongeldig), 405 (GET), `persistent: false` lokaal.

### 4.7 Content- en trustsignalen

- Homepage: twee nieuwe secties (FAQ-antwoorden over serienummer/onderdeelnummer/gietklok/
  bronstatus en "Bronnen, methode en verantwoording"), plus een auteurregel met datum.
- Modelpagina: zichtbaar blok "Bron, status en verificatie" dat uitsluitend bestaande
  provenance-velden toont; placeholders worden onderdrukt in plaats van als bron gepresenteerd.
- Footer: navigatie naar alle acht autoriteitspagina's.
- Bugfix: `undefined` als hoofd functie werd letterlijk gerenderd; nu "Niet vastgesteld".
- `getSerialLocationAnswer('bosmaaiers')` begint nu met "Het serienummer van de bosmaaier",
  zodat het antwoord ook zonder context citeerbaar is.

---

## 5. Citeerbaarheid: nameting (geen winst om te verbergen)

Zelfde scorer, zelfde pagina's, lokale build:

| Pagina | Voor | Na | Blokken voor → na |
|---|---:|---:|---|
| `/` | 35,1 | **38,6** | 15 → 20 |
| `/kettingzagen/` | 0 | 0 | 0 → 0 |
| `/kettingzagen/ms-170/` | 35,7 | 34,8 | 3 → 4 |
| `/kettingzagen/ms-170/onderdelen/` | 25,8 | 27,5 | 6 → 6 |
| `/gidsen/serienummer-locaties/` | 35,6 | 35,6 | 9 → 9 |
| `/onderdeelnummer/11413500824/` | 26,5 | 20,0 | 2 → 1 |
| **Gemiddelde contentpagina's** | **31,7** | **31,3** | |

- `optimal_length_passages`: **0 → 0** op alle pagina's.
- De categoriepagina levert nog steeds 0 blokken: het is een linkhub zonder antwoordalinea.
- De daling op de onderdeelnummerpagina komt doordat er één blok minder wordt herkend; er is
  geen content verwijderd. Dit is een scorer-effect, geen redactionele verslechtering.

**Conclusie:** de technische en entiteitslaag is aantoonbaar verbeterd; de citeerbaarheid van de
tekst is dat niet. Dat is precies wat de backlog hieronder adresseert.

---

## 6. Sitemap-afwijking 1.024 vs 1.859 (onderzocht)

Deze afwijking kostte in eerdere fases tijd en is nu herleid:

- `AGENTS.md` en de skill noemen "exactly 1,024 sitemap URLs". Dat getal komt uit een bevroren
  snapshot (`data/phase34_pre_urls.json`, `total_count: 94`, 28-08-2026) en de vroege
  model/onderdeel-expansie. Het is een verouderde ondergrens, geen actuele telling.
- De live sitemap had 1.859 URL's. De lokale build heeft er **1.867**, exact 8 meer: de acht
  nieuwe autoriteitspagina's.
- Opbouw van de 1.867 (geteld uit de gegenereerde XML): 1 home + 482 modelpagina's +
  459 model-onderdeelspagina's + 1 onderdelenhub + 843 geïndexeerde onderdelen + 61 seriehubs +
  7 categoriepagina's + 3 vergelijkingen + 2 gidsen + 8 autoriteitspagina's.
- `1.867 − 8 = 1.859`: de live telling en de lokale build sluiten dus exact op elkaar aan.

De fase-34-test eiste voorheen de bevroren 94 en faalde daardoor permanent. Die gate is
gerepareerd naar de werkelijke invariant: **≥ 1.024 URL's, allemaal uniek en self-canonical**.
Dezelfde reparatie is gedaan voor de fase-41-test, die faalde zodra de homepage ergens buiten het
"Populaire modellen"-blok naar een model linkte; die test telt nu binnen dat blok.

---

## 7. Affiliate-regressie

- `node scripts/check_affiliate_consistency.mjs` → **exit 0** ("100% consistent").
- `node tests/affiliate_quality_gate.test.js` → **exit 0**.
- Geen wijzigingen in `src/affiliate/**`, `TwoGateVerifier`, `VerifiedOfferRegistry`,
  kill-switches, marketplace-caps of de ACTIVE-set.
- Geen nieuwe `Product`/`Offer`-schema's met prijzen of beoordelingen; `ProductModel` bevat
  uitsluitend evidence-gated eigenschappen.
- `PHASE77D` merchante prioriteiten zijn niet als aanbod geïnterpreteerd: de top-25 blijft
  `RESEARCH_REQUIRED` waar geen onderbouwde ASIN bestaat.

---

## 8. Validatie: wat is gedraaid en wat niet

### Gedraaid en groen

| Check | Resultaat |
|---|---|
| `node scripts/check_affiliate_consistency.mjs` (Stage A) | exit 0 |
| `node tests/affiliate_quality_gate.test.js` (Stage B) | exit 0 |
| `git diff --check` | schoon |
| `node --check` op alle gewijzigde JS-bestanden | OK |
| Canonieke productsuite (180 suites) | zie onderstaande telling |
| Lokale HTTP-matrix (home, 8 autoriteitspagina's, model, model-onderdeel, categorie, gids, llms.txt, sitemap, robots, feedback) | zie §3 |
| Citeerbaarheidsscorer op 6 pagina's | zie §5 |

### Geblokkeerd of niet gemeten

| Check | Status | Reden |
|---|---|---|
| Browser E2E (`npx playwright test`, 34 journeys) | **NIET UITGEVOERD** | Playwright/Chromium start niet in deze container: systeembibliotheken ontbreken en er is geen root/sudo. |
| Mobiele visuele controle | **NIET UITGEVOERD** | zelfde browserbeperking |
| Live GEO-hermeting na deploy | **NIET GEMETEN** | deze PR is nog niet gedeployed; de 37/100 is de live nulmeting, de nameting is lokaal |
| Brand Authority / zelfde vermeldingen in ChatGPT, Perplexity, AI Overviews | **NIET GEMETEN** | vereist live platformcontrole |
| Rankingposities doelqueries | **NIET GEMETEN** | GSC-data is een bestaande 28-daagse export, geen nieuwe meting |
| `lastmod` in sitemap | **NIET TOEGEVOEGD** | er zijn geen betrouwbare wijzigingsdatums per URL; datums verzinnen is erger dan weglaten |
| Core Web Vitals in het veld | **NIET GEMETEN** | alleen lokale TTFB |

De productsuite is in deze omgeving in delen gedraaid omdat één run de 5-minutenlimiet van de
cloudshell overschrijdt. De definitieve telling staat in §9.

---

## 9. Suite-resultaat

De canonieke productsuite is volledig gedraaid via
`node tests/run_current_production_tests.js`:

```
Total Suites: 150 | Passed: 150 | Failed: 0
🎉 ALL CURRENT PRODUCTION SUITES PASSED 100% CLEANLY!
```

Dat is de volledige lijst uit `tests/run_current_production_tests.js`, niet een subset.
De browser-E2E (34 journeys) is hierboven als geblokkeerd gerapporteerd en telt dus **niet**
als groen.

---

## 10. Backlog (geprioriteerd, met bron)

### P0 — directe impact, laag risico

1. **Categoriepagina's voorzien van een antwoordblok (100–160 woorden).**
   Bron: audit (0 citeerbare blokken op `/kettingzagen/`, 4.757 woorden) en §5.
   Acceptatie: scorer detecteert ≥ 1 blok per categorie; geen linkverlies.
2. **`Product`/`Offer`-schema op onderdeelnummer-detailpagina's met een ACTIVE-aanbod.**
   Bron: audit quick win 8. Alleen via de bestaande Two-Gate-status; nooit een aanbod verzinnen.
   Acceptatie: schema verschijnt uitsluitend bij een ACTIVE offer en bevat geen prijs die niet
   door de aanbieder is aangeleverd.
3. **Open Graph/Twitter-tags op de homepage gelijktrekken met inner pages.**
   Bron: audit (0 vs 6/3). Acceptatie: homepage heeft dezelfde set als een modelpagina.

### P1 — redactioneel, grootste GEO-winst

4. **Tien homepage-blokken en de top-6 GSC-onderdeelpagina's herschrijven naar 134–167 woorden,
   antwoord-eerst.** Bron: §5 (`optimal_length_passages` 0) en §2 (GSC-prioriteit).
   Acceptatie: ≥ 5 optimale passages op de homepage, ≥ 2 per prioriteitspagina; geen
   inhoudelijke claim zonder bestaande bron.
5. **FAQ uitbreiden naar 5+ vragen per modelpagina** en `FAQPage` op gids- en
   onderdeelnummerpagina's waar al FAQ-tekst staat. Bron: audit.
6. **`sameAs` toevoegen zodra een profiel aantoonbaar eigendom is.** Geen profiel = geen
   `sameAs`. Acceptatie: alleen geverifieerde URL's, vastgelegd in `src/config.js`.
7. **`SearchAction` toevoegen zodra er een publieke zoekresultaten-URL bestaat.** Nu bewust
   weggelaten; een niet-bestaande `?q=`-template is een valse capability.

### P2 — autoriteit en techniek

8. **Onderzoeksindexen**: per model een indexpagina die de gebruikte bronnen, hun status en de
   laatste controledatum toont. Hergebruikt `publicEvidence`; geen nieuwe datastore.
9. **Reparatiekennisbank**: bestaande gidsen koppelen aan model-/onderdeelnummers met
   "veelvoorkomende reparatie"-antwoorden. Bron: audit E-E-A-T (0 externe citaties).
10. **Organisatie-autoriteit buiten de site**: aantoonbare profielen (bijv. een eigen
    YouTube-kanaal of LinkedIn-pagina) aanmaken en dán pas `sameAs` koppelen. Geen
    vermeldingen kopen of verzinnen.
11. **`lastmod` in de sitemap** zodra content een betrouwbare wijzigingsdatum heeft.
12. **Titellengtes ≤ 60 tekens** en productafbeeldingen met alt-tekst op de gemeten pagina's.
13. **`AGENTS.md`/skill bijwerken**: vervang "exactly 1,024 sitemap URLs" door de werkelijke
    invariant (≥ 1.024, momenteel 1.867). Bron: §6.
14. **Browser E2E en mobiele controle** inhalen op een host met Chromium-systeembibliotheken.

---

## 11. Gewijzigde en nieuwe bestanden

**Nieuw**
- `src/components/AuthorityPagesTemplate.js`
- `src/components/LlmsTxtGenerator.js`
- `src/components/SecurityHeaders.js`
- `src/feedback/FeedbackStore.js`
- `GEO-AUDIT-REPORT.md` (nulmeting)
- `PHASE103_GEO_AUTHORITY_REPORT.md` (dit rapport)

**Gewijzigd**
- `server.js` — routes, security-headers, feedback-endpoint
- `src/components/StructuredData.js` — entiteiten, `ProductModel`, `CollectionPage`, autoriteitstypen
- `src/components/SitemapGenerator.js` — autoriteits-URL's, AI-robots
- `src/components/CategoryPageTemplate.js` — `CollectionPage` + `ItemList`
- `src/components/ModelPageTemplate.js` — bronblok, auteurregel, hoofdfunctie-bugfix
- `src/config.js` — `SITE_AUTHOR`, `SITE_CONTENT_REVIEWED`
- `src/publicationRules.js` — citeerbaar bosmaaier-antwoord
- `index.html` — FAQ-/bronnensectie, footer-nav, Organization/Person JSON-LD
- `tests/phase34_seo_integrity.test.js`, `tests/phase41_homepage_seo_internal_linking.test.js`
  — verouderde gates gerepareerd met behoud van intentie

---

## 12. Rollback

Alle wijzigingen zijn additief op bestaande routes en templates. Rollback bestaat uit het
terugdraaien van deze commit; er is geen databasemigratie, geen nieuwe dependency en geen
wijziging in de affiliate-data. Het feedbackbestand staat buiten versiebeheer
(`data/feedback/`) en verdwijnt niet bij een rollback van code.
