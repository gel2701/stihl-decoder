# GEO Audit Report: STIHLDecoder.nl

**Audit Date:** 2 december 2026
**URL:** https://www.stihldecoder.nl/ (canonical host; non-www 301 → www)
**Business Type:** E-commerce / Publisher-hybride (onderdeelnummers + modeldata + kennisbankgidsen)
**Pages Analyzed:** 7 (homepage, categorie, modelpagina, onderdelenpagina, onderdeelnummer-index, onderdeelnummer-detail, gids)
**Toolkit:** geo-seo-claude @ `989cae0`, geïnstalleerd in `.agents/skills/geo/`

---

## Executive Summary

**Overall GEO Score: 37/100 (Critical)**

De technische basis is goed: server-side gerenderde HTML, robots.txt staat alle AI-crawlers toe
(steekproef met GPTBot/OAI-SearchBot/ClaudeBot/PerplexityBot gaf overal HTTP 200), TTFB 54–176 ms en
correcte canonicals. Maar de site is voor generatieve engines nauwelijks citeerbaar: geen enkele
contentpassage haalt de optimale citatielengte, er is geen `llms.txt`, er bestaat geen
machine-leesbare entiteit (Organization + sameAs) en er zijn geen auteur-, datum- of bron-signalen.
Daarmee zijn Brand Authority en Platform Optimization de zwakste categorieën.

### Score Breakdown

| Category | Score | Weight | Weighted Score |
|---|---|---|---|
| AI Citability | 43/100 | 25% | 10.75 |
| Brand Authority | 15/100 | 20% | 3.00 |
| Content E-E-A-T | 36/100 | 20% | 7.20 |
| Technical GEO | 62/100 | 15% | 9.30 |
| Schema & Structured Data | 40/100 | 10% | 4.00 |
| Platform Optimization | 32/100 | 10% | 3.20 |
| **Overall GEO Score** | | | **37.45 → 37/100** |

Formule uit `geo-audit/SKILL.md`:
`(43×0.25) + (15×0.20) + (36×0.20) + (62×0.15) + (40×0.10) + (32×0.10) = 37.45`

---

## Critical Issues (Fix Immediately)

1. **Geen Organization-entiteit en geen `sameAs`.** Homepage levert alleen `WebSite`,
   `WebApplication` en `FAQPage`; er is nergens een `Organization`-node met `url`, `logo`,
   `sameAs`, `knowsAbout`. AI-systemen kunnen het merk STIHLDecoder daardoor niet als entiteit
   koppelen — extra riskant omdat de merknaam op een bestaand handelsmerk (STIHL) lijkt.
2. **Geen enkele passage in de optimale citatielengte (134–167 woorden).** `optimal_length_passages: 0`
   op de gemeten pagina's; de blokken zijn 22–105 woorden en missen een zelfstandige definitie- of
   antwoordzin. AI-citatie is hiermee structureel onwaarschijnlijk, ondanks goede inhoud.
3. **Geen `llms.txt`** (`/llms.txt` → 404). Snelste technische GEO-winst, en de toolkit genereert
   het bestand kant-en-klaar.
4. **Geen auteur, datum of bronverwijzing.** TechArticle bevat geen `author`, `datePublished` of
   `dateModified`; op de modelpagina staat geen zichtbare "laatst bijgewerkt"; de gidspagina heeft
   **0 externe links** (geen primaire bron naar stihl.com). Voor een site die "bronstatus"
   als kernbelofte heeft, is dat het grootste geloofwaardigheidslek.

## High Priority Issues

- **FAQ-dekking te smal:** homepage heeft 4 FAQ-vragen, modelpagina 1 FAQ-blok, gids- en
  onderdeelnummerpagina's geen FAQ-schema (rubric: 5+ vragen = volle punten).
- **Geen About/contact/disclaimer:** `/over/`, `/over-ons/`, `/contact/`, `/disclaimer/`,
  `/voorwaarden/` → 404; alleen `/privacy/` bestaat. Trust-signaal én E-E-A-T-basis ontbreekt.
- **Alle security-headers ontbreken:** `Strict-Transport-Security`, `Content-Security-Policy`,
  `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy` zijn alle
  zes `null` op de homepage.
- **Geen `SearchAction`** in de `WebSite`-node, terwijl de site een decoder/zoekfunctie heeft.
- **Onderdeelnummerpagina's hebben alleen `WebPage`** — geen `Product`/`Offer`/`AggregateRating`,
  dus geen rich-result- of AI-shopping-signaal op 1.000+ commerciële pagina's.

## Medium Priority Issues

- Geen zichtbare publicatie-/wijzigingsdatum op contentpagina's (platform-rubric: 0/5).
- Geen author byline of credential-blok (platform-rubric: 0/5; content-rubric: 0/5).
- Geen afbeeldingen op de gemeten pagina's (0 per pagina) — geen alt-probleem, maar ook geen
  visueel bewijs of productcontext voor AI-/image-surfaces.
- Sitemap (`1859` URL's) bevat **geen `lastmod`**; freshness is voor crawlers onzichtbaar.
- Categoriepagina `/kettingzagen/` (4.757 woorden) levert 0 citeerbare blokken volgens de scorer:
  het is een linkhub zonder antwoordalinea's.
- Geen `knowsAbout` en geen `speakable` op artikelen.

## Low Priority Issues

- Homepage heeft **0 Open Graph/Twitter-tags**, terwijl inner pages er 6 + 3 hebben — inconsistent.
- Titel-lengtes 62–89 tekens (meerdere > 60, dus afkapping in SERP's).
- Geen `hreflang` (acceptabel bij één taal, `lang="nl"` is correct gezet).
- Interne linkhiërarchie is sterk (tot 913 interne links op de index), maar de categoriepagina's
  mengen 668 externe links op de onderdelenpagina zonder `rel`-differentiatie.

---

## Category Deep Dives

### AI Citability (43/100)
Gemeten met `citability_scorer.py`:

| Page | Avg score | Blocks | A/B/C/D/F |
|---|---|---|---|
| `/` | 35.1 | 15 | 0/0/1/5/9 |
| `/kettingzagen/` | 0 (geen blokken) | 0 | – |
| `/kettingzagen/ms-170/` | 35.7 | 3 | 0/0/0/1/2 |
| `/kettingzagen/ms-170/onderdelen/` | 25.8 | 6 | 0/0/0/0/6 |
| `/gidsen/serienummer-locaties/` | 35.6 | 9 | 0/1/1/1/6 |
| `/onderdeelnummer/11413500824/` | 26.5 | 2 | 0/0/0/0/2 |

Gemiddelde over de contentpagina's: **31.7**. Beste blokken: FAQ homepage (54/C) en
"Wat is een STIHL Serienummer?" op de gids (66/B, 105 woorden — dichtst bij citeerbaar).
Crawler-toegang is perfect (robots staat alles toe, alle AI-UA's 200); `llms.txt` ontbreekt.
Categorie-score = citability 70% + crawler-toegang 20% + llms.txt 10% → 43.

### Brand Authority (15/100)
`brand_scanner.py "STIHLDecoder"` vindt geen enkele platformaanwezigheid (YouTube-kanaal,
Reddit, Wikipedia, LinkedIn: alle `false`/`null`). Geen `Organization`-schema, geen `sameAs`,
geen Wikidata-entiteit. Dit is de zwaarste categorie (20% gewicht) en de belangrijkste reden dat
de totaalscore onder 40 blijft. *Let op:* dit zijn signaalmetingen; of ChatGPT/Perplexity het merk
daadwerkelijk noemen is hier niet getest.

### Content E-E-A-T (36/100)
Sterk: technische diepgang (serienummer-semantiek, gietklokken, onderdeelnummer vs. gietnummer),
correct jargon, en expliciete transparantie over bronstatus (past bij de
`Bevestigde compatibiliteit`-formulering). Zwak: geen auteur en geen credentials, geen
methodologie-uitleg, geen originele data met bron, 0 externe citaties, geen about/contact/team,
geen datums.

### Technical GEO (62/100)
Goed: SSR (`has_ssr_content: true`), 1.444 woorden server-side HTML op de homepage, TTFB
0,054–0,176 s, correcte `canonical` op elke pagina, non-www → www 301, `robots.txt` met sitemap,
JSON-LD in de HTML-bron (niet JS-geïnjecteerd), viewport correct. Zwak: geen `llms.txt`, alle
security-headers ontbreken, geen `lastmod` in de sitemap.

### Schema & Structured Data (40/100)
Rubric uit `geo-schema/SKILL.md`: Organization/Person 0/15 · sameAs 0/15 · Article met auteur 0/10 ·
business-type-specifiek 5/10 · WebSite+SearchAction 0/5 · BreadcrumbList 5/5 · JSON-LD 5/5 ·
SSR 10/10 · speakable 0/5 · validiteit 10/10 · knowsAbout 0/5 · geen deprecated 5/5 = **40**.

Aangetroffen types: home `WebSite` + `WebApplication` + `FAQPage`; categorie `BreadcrumbList`;
model `BreadcrumbList` + `TechArticle` + `FAQPage`; onderdelen `BreadcrumbList` + `WebPage`;
onderdeelnummer `BreadcrumbList` + `WebPage`; gids `BreadcrumbList` + `TechArticle`.

### Platform Optimization (32/100)
Bruikbaar voor AI Overviews: vraag-headings en FAQ-antwoorden op modelpagina's, heldere
URL-hiërarchie, tabellen op de onderdelenpagina's. Ontbrekend: entiteiten (Wikipedia/Wikidata
0 punten elk), datums, byline, gestructureerde statistieken met bron. De rubricpost
"ranks in top 10 voor doelqueries" (20 punten) is **niet gemeten** en dus op 0 gezet — dat alleen
al drukt deze categorie met 20 punten.

---

## Quick Wins (Implement This Week)

1. **`llms.txt` publiceren.** Genereer met
   `.agents/skills/geo/scripts/llmstxt_generator.py https://www.stihldecoder.nl` en zet het bestand
   als static route live. Kost een uur, raakt Technical + Citability.
2. **Organization-schema + `sameAs` op de homepage.** `@type: Organization`, `url`, `logo`,
   `sameAs` (YouTube/LinkedIn/X/EU-transparantieregister — alleen wat echt bestaat),
   `knowsAbout: ["STIHL onderdeelnummers", "serienummers", "modelidentificatie"]`.
   Goed voor +30 schemapunten en het belangrijkste entiteitssignaal.
3. **Tien homepage-blokken herschrijven naar 134–167 woorden met antwoord-eerst.** Begin elk blok
   met één zelfstandige definitiezin ("Een STIHL serienummer is …") en werk daarna uit. Dit is de
   zwaarste categorie (25%) en de scorer toont nu 9 F-blokken op de homepage.
4. **FAQ uitbreiden naar 5+ vragen per modelpagina** en `FAQPage` toevoegen op gids- en
   onderdeelnummerpagina's waar al FAQ-tekst staat.
5. **Security-headers aanzetten** in `server.js`/Render: HSTS, `X-Content-Type-Options`,
   `Referrer-Policy`, `X-Frame-Options`, en CSP in report-only. Vijf regels, directe trust-winst.
6. **Zichtbare "Laatst bijgewerkt"-datum + auteur** (naam, rol, en een korte bio-pagina) op
   model- en gidspagina's, plus `author`/`dateModified` in `TechArticle`.
7. **Bronlinks toevoegen** aan de gidsen (0 externe links nu): per bewering één link naar de
   officiële STIHL-handleiding of het onderdelenschema.
8. **`Product`/`Offer`-schema op onderdeelnummer-detailpagina's** waar een Amazon-aanbod actief is,
   met de bestaande Two-Gate-status als `additionalProperty`.
9. **About/contact/disclaimer aanmaken** (nu 404) en vanuit de footer linken.
10. **Open Graph-tags op de homepage** gelijktrekken met de inner pages.

## 30-Day Action Plan

### Week 1: Techniek & entiteit
- [ ] `llms.txt` genereren en deployen
- [ ] Organization-schema + sameAs + knowsAbout op homepage
- [ ] Security-headers in de server config
- [ ] `lastmod` in de sitemap-generator

### Week 2: Citeerbaarheid
- [ ] Homepage: 10 blokken herschrijven naar 134–167 woorden, antwoord-eerst
- [ ] Categoriepagina's: intro-antwoordblok van 100+ woorden boven de linklijst
- [ ] FAQ naar 5+ vragen op alle modelpagina's

### Week 3: E-E-A-T & trust
- [ ] Auteur + bio + `author`/`dateModified` in schema
- [ ] Bronlinks in alle gidsen
- [ ] About/contact/disclaimerpagina's live

### Week 4: Platform & commerce
- [ ] `Product`/`Offer`-schema op actieve onderdeelnummers
- [ ] Open Graph op homepage, titellengtes ≤ 60 tekens
- [ ] Herhaalmeting met `citability_scorer.py` en deze audit

---

## Appendix: Pages Analyzed

| URL | Status | Words | Schema | Citability |
|---|---|---|---|---|
| `/` | 200 | 1.444 | WebSite, WebApplication, FAQPage | 35.1 |
| `/kettingzagen/` | 200 | 4.757 | BreadcrumbList | 0 (geen blokken) |
| `/kettingzagen/ms-170/` | 200 | 626 | BreadcrumbList, TechArticle, FAQPage | 35.7 |
| `/kettingzagen/ms-170/onderdelen/` | 200 | 6.015 | BreadcrumbList, WebPage | 25.8 |
| `/onderdeelnummer/` | 200 | 5.893 | BreadcrumbList, WebPage | – |
| `/onderdeelnummer/11413500824/` | 200 | – | – | 26.5 |
| `/gidsen/serienummer-locaties/` | 200 | 615 | BreadcrumbList, TechArticle | 35.6 |

**Overige metingen:** robots.txt 200 (`Allow: /`, disallow `/admin/`, `/api/`, `/intern/`);
`/llms.txt` 404; sitemap 200 met 1.859 URL's en 0 `lastmod`; `/over/`, `/over-ons/`, `/contact/`,
`/disclaimer/`, `/voorwaarden/` 404; `/privacy/` 200; TTFB 0,054–0,176 s; 6 security-headers
afwezig; 0 afbeeldingen op de gemeten pagina's; homepage 0 OG-tags vs. 6 op inner pages.

**Niet gemeten (beperking van deze run):** daadwerkelijke vermeldingen in ChatGPT/Perplexity/
Google AI Overviews, rankingposities voor doelqueries, Core Web Vitals in het veld (alleen TTFB),
en JS-gerenderde varianten (Playwright-browser start niet in deze container).
